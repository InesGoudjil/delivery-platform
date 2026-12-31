'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getServerAdminServices, getServerServices } from '@/core/server';
import { changeEmailSchema, profileNameSchema, setPasswordSchema } from '@/lib/validations/auth';
import { resolveMediaUrl } from '@/lib/media';
import { breachedPasswordProblem } from '@/lib/security/breached-password';
import { safeReturnPath } from '@/lib/security/return-path';
import { TERMS_VERSION } from '@/lib/legal/terms';
import { RATELIMIT_POLICIES } from '@/lib/upstash';
import { authErrorCode, authErrorMessage, captchaTokenFrom, rateLimitRefusal, requestOrigin } from '@/lib/auth/form-helpers';
import { createScopedLogger } from '@/lib/logger';

/**
 * The signed-in user's own account: name, photo, email address, password and terms acceptance. The
 * Account & security page uses all but the last one, which is /accept-terms.
 */

const log = createScopedLogger({ actionGroup: 'account' });

export interface AccountState {
  error?: string | null;
  success?: string | null;
}

export interface Account {
  name: string;
  /** The photo to show, or null. */
  photoUrl: string | null;
  email: string | null;
  /** The address an email change is waiting to confirm, if any. */
  pendingEmail: string | null;
  createdAt: string | null;
  /** False for Google-only accounts, which can set one. Null when it couldn't be read. */
  hasPassword: boolean | null;
  hasGoogle: boolean;
}

/** The signed-in person's profile and sign-in details, for the Account & security page. */
export async function getAccountAction(): Promise<{ success: true; data: Account } | { success: false; error: string }> {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) return { success: false, error: 'You must be signed in.' };

    const [profile, hasPassword] = await Promise.all([
      services.profile.getProfile(user.id),
      getServerAdminServices()
        .then((admin) => admin.profile.hasPassword(user.id))
        .catch((err) => {
          log.warn({ err, userId: user.id }, 'Could not read the password status');
          return null;
        }),
    ]);

    return {
      success: true,
      data: {
        name: profile?.fullName ?? String(user.user_metadata?.full_name ?? ''),
        photoUrl: resolveMediaUrl(profile?.avatarUrl || user.user_metadata?.avatar_url) || null,
        email: user.email ?? null,
        pendingEmail: user.new_email ?? null,
        createdAt: user.created_at ?? null,
        hasPassword,
        hasGoogle: (user.identities ?? []).some((identity) => identity.provider === 'google'),
      },
    };
  } catch (err) {
    log.error({ err }, 'Reading the account failed');
    return { success: false, error: "Couldn't load your account." };
  }
}

/** Changes the signed-in person's own name. */
export async function updateProfileNameAction(name: string): Promise<AccountState> {
  const parsed = profileNameSchema.safeParse({ name });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message || 'Please check your name.' };

  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) return { error: 'You must be signed in to change your name.' };

    await services.profile.updateProfile(user.id, { fullName: parsed.data.name });
    const { error } = await services.auth.updateUserMetadata({ full_name: parsed.data.name });
    if (error) log.warn({ err: error, userId: user.id }, 'Name saved, but its copy in Supabase Auth was not');

    revalidatePath('/[workspaceSlug]', 'layout');
    return { success: 'Name saved.' };
  } catch (err) {
    log.error({ err }, 'Changing the name failed');
    return { error: "Couldn't save your name. Please try again." };
  }
}

/** Removes the signed-in person's own photo, from storage too when they uploaded it here. */
export async function removeProfilePhotoAction(): Promise<AccountState> {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) return { error: 'You must be signed in to remove your photo.' };

    const previous = (await services.profile.getProfile(user.id))?.avatarUrl ?? null;
    await services.profile.updateProfile(user.id, { avatarUrl: null });
    // Menus fall back to this copy (Google fills it in), so it goes too.
    const { error } = await services.auth.updateUserMetadata({ avatar_url: null });
    if (error) log.warn({ err: error, userId: user.id }, 'Photo removed, but its copy in Supabase Auth was not');
    if (previous) await services.upload.deleteProfilePhoto(user.id, previous);

    revalidatePath('/[workspaceSlug]', 'layout');
    revalidatePath('/p/[handle]', 'page');
    return { success: 'Photo removed.' };
  } catch (err) {
    log.error({ err }, 'Removing the profile photo failed');
    return { error: "Couldn't remove your photo. Please try again." };
  }
}

/** Adds a password to an account that has none yet (it signed up with Google). */
export async function setPasswordAction(prevState: AccountState | null, formData: FormData): Promise<AccountState> {
  const parsed = setPasswordSchema.safeParse({
    newPassword: formData.get('new-password'),
    confirmPassword: formData.get('confirm-password'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || 'Please check your password.' };
  }

  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) return { error: 'You must be signed in to set a password.' };

    const refusal = await rateLimitRefusal(RATELIMIT_POLICIES.passwordChange, [user.id]);
    if (refusal) return { error: refusal };

    // Only for accounts without a password: anyone else must give their current one.
    if (await (await getServerAdminServices()).profile.hasPassword(user.id)) {
      return { error: 'Your account already has a password. Change it with your current password.' };
    }

    const leaked = await breachedPasswordProblem(parsed.data.newPassword);
    if (leaked) return { error: leaked };

    const { error } = await services.auth.updateUserPassword(parsed.data.newPassword);
    if (error) return { error: authErrorMessage(error) };

    // As with a password change: every other login ends, this one stays.
    try {
      const current = await services.auth.getSessionIdentity();
      if (current && current.userId === user.id) await services.session.revokeAllOtherSessions(current);
      const { error: othersError } = await services.auth.signOutOthers();
      if (othersError) throw othersError;
    } catch (err) {
      log.warn({ err }, 'Password set, but signing out other devices failed');
    }

    return { success: 'Password set. You can now also sign in with your email address and this password.' };
  } catch (err) {
    log.error({ err }, 'Setting a password failed');
    return { error: 'Failed to set the password. Please try again.' };
  }
}

/**
 * Starts an email change. Supabase sends a confirmation link to the new address and, with
 * "Secure email change" on, one to the current address too. The change happens once they're opened
 * (/api/auth/confirm, then /email-change).
 */
export async function changeEmailAction(prevState: AccountState | null, formData: FormData): Promise<AccountState> {
  const parsed = changeEmailSchema.safeParse({ email: formData.get('email') });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || 'Please enter a valid email address.' };
  }
  const newEmail = parsed.data.email;

  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) return { error: 'You must be signed in to change your email address.' };
    if (user.email && user.email.toLowerCase() === newEmail.toLowerCase()) {
      return { error: "That's already your email address." };
    }

    // Whoever controls the address controls the account, so an open session isn't enough: the
    // current password too. Google-only accounts have none; both inboxes still have to confirm.
    // If that can't be read, this fails: better than skipping the check.
    if (user.email && (await (await getServerAdminServices()).profile.hasPassword(user.id))) {
      const currentPassword = formData.get('current-password');
      if (typeof currentPassword !== 'string' || currentPassword === '') {
        return { error: 'Enter your current password to change your email address.' };
      }
      const tooMany = await rateLimitRefusal(RATELIMIT_POLICIES.passwordChange, [user.id]);
      if (tooMany) return { error: tooMany };
      const check = await services.auth.verifyPassword(user.email, currentPassword, captchaTokenFrom(formData));
      if (!check.ok) {
        return {
          error: authErrorCode(check) === 'invalid_credentials' ? 'Your current password is incorrect.' : authErrorMessage(check),
        };
      }
    }

    const refusal = await rateLimitRefusal(RATELIMIT_POLICIES.emailChange, [user.id]);
    if (refusal) return { error: refusal };

    // Only Supabase's own link (`{{ .ConfirmationURL }}`) uses this; the token_hash template
    // links to /api/auth/confirm.
    const { error } = await services.auth.requestEmailChange(newEmail, `${await requestOrigin()}/api/auth/callback`);
    if (error) return { error: authErrorMessage(error) };

    return {
      success: `We sent confirmation links to ${newEmail} and to your current address. Open both to finish the change.`,
    };
  } catch (err) {
    log.error({ err }, 'Starting an email change failed');
    return { error: 'Failed to start the email change. Please try again.' };
  }
}

/** /accept-terms: records that the signed-in user accepts the current Terms, then moves on. */
export async function acceptTermsAction(formData: FormData): Promise<void> {
  const returnTo = safeReturnPath(formData.get('redirect') as string | null, '/');

  const services = await getServerServices();
  const user = await services.auth.getCurrentUser();
  if (!user) redirect(`/login?redirect=${encodeURIComponent(`/accept-terms?redirect=${encodeURIComponent(returnTo)}`)}`);

  if (formData.get('accept_terms') !== 'on') {
    redirect(`/accept-terms?redirect=${encodeURIComponent(returnTo)}&error=required`);
  }

  // Users can't write these columns themselves (trigger); the server records them.
  await (await getServerAdminServices()).profile.recordTermsAcceptance(user.id, TERMS_VERSION);

  if (returnTo !== '/') redirect(returnTo);
  const [workspace] = await services.workspace.getUserWorkspaces(user.id).catch(() => []);
  redirect(workspace ? `/${workspace.slug}` : '/');
}
