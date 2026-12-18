import { Workspace, WorkspaceFeatures, WorkspaceFeatureConfig, AccountType, Language } from '@/core/entities/workspace';
import { CreateWorkspaceDTO, IWorkspaceRepository, IWorkspaceFeaturesRepository } from '@/core/repositories/workspace.repository';
import { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import { IPlanRepository } from '@/core/repositories/plan.repository';
import { IWorkspaceMemberRepository } from '@/core/repositories/workspace-member.repository';
import { WORKSPACE_LIMIT_MESSAGE } from '@/lib/plan-limits';
import { createScopedLogger } from '@/lib/logger';
import { isReservedWorkspaceSlug } from '@/lib/workspaces/reserved-slugs';

const log = createScopedLogger({ service: 'WorkspaceService' });

/** The first one, and five more. The database has the same limit (enforce_workspace_limit). */
const MAX_OWNED_WORKSPACES = 6;

export interface TeamWorkspaceEligibility {
  eligible: boolean;
  /** Why not: no active plan with team seats, or too many workspaces. */
  blocker?: 'plan' | 'limit';
  reason?: string;
}

export class WorkspaceService {
  constructor(
    private readonly workspaceRepo: IWorkspaceRepository,
    private readonly featuresRepo: IWorkspaceFeaturesRepository,
    private readonly subscriptionRepo: ISubscriptionRepository,
    private readonly planRepo: IPlanRepository,
    private readonly memberRepo?: IWorkspaceMemberRepository,
    /**
     * Service role: members can't create workspaces themselves. Owner ids always come from the
     * verified session, and lookups by owner or slug must see what row-level security hides.
     */
    private readonly serverWorkspaceRepo: IWorkspaceRepository = workspaceRepo,
    private readonly serverMemberRepo: IWorkspaceMemberRepository | undefined = memberRepo
  ) {}

  async getWorkspaceById(id: string): Promise<Workspace | null> {
    return this.workspaceRepo.findById(id);
  }

  async getWorkspaceByOwnerId(ownerId: string): Promise<Workspace | null> {
    return this.workspaceRepo.findByOwnerId(ownerId);
  }

  async getWorkspaceBySlug(slug: string): Promise<Workspace | null> {
    return this.workspaceRepo.findBySlug(slug);
  }

  async listAllWorkspaces(): Promise<Workspace[]> {
    return this.workspaceRepo.listAllWorkspaces();
  }

  async getOrCreateWorkspace(
    ownerId: string,
    brandName?: string,
    accountType: AccountType = 'individual'
  ): Promise<Workspace> {
    // Not through the caller's session: if it couldn't see their workspace, they'd get a second one.
    const existing = await this.serverWorkspaceRepo.findByOwnerId(ownerId);
    if (existing) return existing;

    const baseName = brandName || 'My Studio';
    const uniqueSlug = await this.uniqueSlug(slugBase(baseName) || 'studio');

    return this.createOwnedWorkspace(
      {
        ownerId,
        brandName: baseName,
        slug: uniqueSlug,
        accentColor: '#F5551D',
        defaultLanguage: 'ar',
        accountType,
      },
      (workspaceId) => this.startOnFreePlan(workspaceId)
    );
  }

  private async startOnFreePlan(workspaceId: string): Promise<void> {
    const plan = await this.planRepo.findBySlug('starter');
    if (!plan) return;
    await this.subscriptionRepo.create({
      workspaceId,
      planId: plan.id,
      status: 'active',
      currency: 'USD',
      trialEndsAt: null,
    });
  }

  /**
   * A workspace with its owner's membership and its subscription, or none of them: row-level
   * security reads the membership, so a workspace without one would lock its owner out.
   */
  private async createOwnedWorkspace(
    dto: CreateWorkspaceDTO,
    subscribe: (workspaceId: string) => Promise<void>
  ): Promise<Workspace> {
    const workspace = await this.serverWorkspaceRepo.create(dto);
    try {
      await this.serverMemberRepo?.addMember(workspace.id, dto.ownerId, 'owner');
      await subscribe(workspace.id);
      return workspace;
    } catch (err) {
      await this.serverWorkspaceRepo.delete(workspace.id).catch((cleanupErr) => {
        log.error({ err: cleanupErr, workspaceId: workspace.id }, 'Could not remove a half-made workspace');
      });
      throw err;
    }
  }

  async getUserWorkspaces(userId: string): Promise<Workspace[]> {
    const owned = await this.workspaceRepo.listByOwnerId(userId);

    let memberWorkspaces: Workspace[] = [];
    if (this.memberRepo) {
      try {
        const memberships = await this.memberRepo.listByUserId(userId);
        const memberWorkspaceIds = memberships
          .map((m) => m.workspaceId)
          .filter((id) => !owned.some((o) => o.id === id));

        if (memberWorkspaceIds.length > 0) {
          memberWorkspaces = await this.workspaceRepo.listByIds(memberWorkspaceIds);
        }
      } catch (err: any) {
        log.warn({ err, userId }, 'Error fetching member workspaces');
      }
    }

    const all = [...owned, ...memberWorkspaces];
    // Their own first, then the oldest.
    return all.sort((a, b) => {
      const own = Number(b.ownerId === userId) - Number(a.ownerId === userId);
      return own || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  }

  /**
   * Whether the user may create another workspace. They need to own one on an active plan with
   * team seats (70mm, Enterprise). A trial doesn't count, or each trial could start the next one,
   * and neither does being a member of someone else's workspace. The plan itself decides, not
   * per-workspace seat overrides. Every "create workspace" control asks this.
   */
  async checkTeamWorkspaceEligibility(userId: string): Promise<TeamWorkspaceEligibility> {
    const [owned, plans] = await Promise.all([
      this.serverWorkspaceRepo.listByOwnerId(userId),
      this.planRepo.listAllPlans(),
    ]);
    const subscriptions = await Promise.all(owned.map((w) => this.subscriptionRepo.findByWorkspaceId(w.id)));
    const hasTeamPlan = subscriptions.some((sub) => {
      if (sub?.status !== 'active') return false;
      const plan = plans.find((p) => p.id === sub.planId);
      return Number(plan?.features?.team_seats ?? 1) > 1;
    });

    if (!hasTeamPlan) {
      const studioName = plans.find((p) => p.slug === 'studio')?.name ?? '70mm';
      return {
        eligible: false,
        blocker: 'plan',
        reason: `Creating another workspace requires the ${studioName} plan.`,
      };
    }

    if (owned.length >= MAX_OWNED_WORKSPACES) {
      return { eligible: false, blocker: 'limit', reason: WORKSPACE_LIMIT_MESSAGE };
    }

    return { eligible: true };
  }

  /** Another workspace, for a separate brand. It starts on the free plan and is billed on its own. */
  async createTeamWorkspace(
    ownerId: string,
    brandName: string,
    slug?: string,
    accentColor?: string,
    defaultLanguage: Language = 'ar'
  ): Promise<Workspace> {
    const eligibility = await this.checkTeamWorkspaceEligibility(ownerId);
    if (!eligibility.eligible) {
      throw new Error(eligibility.reason || 'Cannot create a workspace at this time.');
    }

    const baseName = brandName.trim();
    const uniqueSlug = await this.uniqueSlug(slugBase(slug || baseName) || 'studio');

    return this.createOwnedWorkspace(
      {
        ownerId,
        brandName: baseName,
        slug: uniqueSlug,
        accentColor: accentColor || '#f5551d',
        defaultLanguage,
      },
      (workspaceId) => this.startOnFreePlan(workspaceId)
    );
  }

  async updateWorkspaceBranding(
    workspaceId: string,
    data: {
      brandName?: string;
      logoUrl?: string | null;
      customDomain?: string | null;
      accentColor?: string | null;
      defaultLanguage?: Language;
      accountType?: AccountType;
    }
  ): Promise<Workspace> {
    return this.workspaceRepo.update(workspaceId, data);
  }

  async updateWorkspaceFeatures(
    workspaceId: string,
    features: WorkspaceFeatureConfig
  ): Promise<WorkspaceFeatures> {
    return this.featuresRepo.upsertFeatures(workspaceId, features);
  }

  async updateWorkspace(workspaceId: string, data: Partial<Workspace>): Promise<Workspace> {
    return this.workspaceRepo.update(workspaceId, data);
  }

  /**
   * Renames a workspace and moves it to a slug made from the new name. Only for a workspace nobody
   * has used yet (Admin → Users → New client): links to the old address stop working. A name with
   * no Latin letters or digits keeps the current slug.
   */
  async renameNewWorkspace(workspaceId: string, brandName: string): Promise<Workspace> {
    const current = await this.workspaceRepo.findById(workspaceId);
    if (!current) throw new Error('Workspace not found.');
    const name = brandName.trim();
    const base = slugBase(name);
    const slug = !base || base === current.slug ? current.slug : await this.uniqueSlug(base);
    return this.workspaceRepo.update(workspaceId, { brandName: name, slug });
  }

  /** `base`, or `base-1`, `base-2`… if it's taken, or one of the site's own routes uses it. */
  private async uniqueSlug(base: string): Promise<string> {
    let slug = base;
    let counter = 1;
    while (isReservedWorkspaceSlug(slug) || (await this.serverWorkspaceRepo.findBySlug(slug))) {
      slug = `${base}-${counter}`;
      counter++;
    }
    return slug;
  }
}

/** Lowercase letters, digits and single hyphens from `name`; empty when nothing is left. */
function slugBase(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

