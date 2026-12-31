/**
 * Finds or creates the paid plans in LIVE Stripe and points the plans table at the live prices.
 *
 *   node --env-file=.env scripts/link-live-stripe-prices.mjs            shows what it would do, changes nothing
 *   node --env-file=.env scripts/link-live-stripe-prices.mjs --apply    does it
 *   node --env-file=.env scripts/link-live-stripe-prices.mjs --restore  puts the previous price IDs back
 *
 * Uses STRIPE_SECRET_KEY from the env file when it is a live key (--env-file=.env.prod), otherwise asks for
 * it with hidden typing. The key is never saved or printed.
 * Safe to run again: a live price that already matches a plan is reused.
 * The database is the one in the env file. Test checkouts on that database stop working after --apply.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const lookupKey = (plan) =>
  `cinespace_${plan.slug}_${plan.price_cents}_${plan.currency.toLowerCase()}_${plan.billing_interval}`;

/** The plan's live price: the one already made for it, or a new product and price. Null in a dry run. */
export async function ensurePrice(stripe, plan, apply) {
  const key = lookupKey(plan);
  const found = await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  if (found.data[0]) return { id: found.data[0].id, created: false };
  // Made before this script (copied from test mode): same product name, amount, currency and interval.
  const names = [plan.name, `${plan.name} (yearly)`];
  const same = [];
  for await (const price of stripe.prices.list({ active: true, type: "recurring", limit: 100, expand: ["data.product"] })) {
    if (
      price.product.active &&
      names.includes(price.product.name) &&
      price.unit_amount === plan.price_cents &&
      price.currency === plan.currency.toLowerCase() &&
      price.recurring?.interval === plan.billing_interval &&
      price.recurring.interval_count === 1
    ) {
      same.push(price);
    }
  }
  if (same.length > 1) throw new Error(`Several live prices match ${plan.slug}: archive the extra ones in Stripe first.`);
  if (same[0]) return { id: same[0].id, created: false };
  if (!apply) return { id: null, created: true };
  const price = await stripe.prices.create(
    {
      currency: plan.currency.toLowerCase(),
      unit_amount: plan.price_cents,
      recurring: { interval: plan.billing_interval },
      lookup_key: key,
      product_data: { name: plan.name, metadata: { plan_slug: plan.slug } },
    },
    { idempotencyKey: `link-${key}` }
  );
  return { id: price.id, created: true };
}

export function checkPlans(plans) {
  if (plans.length === 0) throw new Error("No active paid plan found in the database.");
  for (const plan of plans) {
    if (!["month", "year"].includes(plan.billing_interval) || !Number.isInteger(plan.price_cents)) {
      throw new Error(`Plan ${plan.slug} has an unexpected price or interval.`);
    }
  }
}

function askHidden(question) {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal, so the key can be typed.");
  return new Promise((resolve, reject) => {
    process.stdout.write(question);
    let typed = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const finish = (settle) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeAllListeners("data");
      process.stdout.write("\n");
      settle();
    };
    process.stdin.on("data", (chunk) => {
      for (const char of chunk) {
        if (char === "\u0003") return finish(() => reject(new Error("Stopped.")));
        if (char === "\r" || char === "\n") return finish(() => resolve(typed.trim()));
        if (char === "\u007f") typed = typed.slice(0, -1);
        else typed += char;
      }
    });
  });
}

async function main() {
  const apply = process.argv.includes("--apply");
  const restore = process.argv.includes("--restore");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.");
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const project = new URL(url).hostname.split(".")[0];
  const backupFile = join(homedir(), `cinespace-price-ids-before-live-${project}.json`);
  console.log(`Database: ${project}`);

  const setPrice = async (id, priceId) => {
    const { data, error } = await db.from("plans").update({ stripe_price_id: priceId }).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (data.length !== 1) throw new Error(`Plan ${id} was not updated.`);
  };

  if (restore) {
    if (!existsSync(backupFile)) throw new Error(`No backup at ${backupFile}`);
    for (const plan of JSON.parse(readFileSync(backupFile, "utf8"))) {
      await setPrice(plan.id, plan.stripe_price_id);
      console.log(`${plan.slug}: back to ${plan.stripe_price_id}`);
    }
    return;
  }

  const { data: plans, error } = await db
    .from("plans")
    .select("id, name, slug, price_cents, currency, billing_interval, stripe_price_id")
    .eq("is_active", true)
    .gt("price_cents", 0)
    .order("price_cents");
  if (error) throw new Error(error.message);
  checkPlans(plans);

  // A live STRIPE_SECRET_KEY in the env file is used; otherwise the key is asked for.
  const fromEnv = process.env.STRIPE_SECRET_KEY ?? "";
  const key = /^(sk|rk)_live_/.test(fromEnv) ? fromEnv : await askHidden("Live secret key (typing is hidden): ");
  if (!/^(sk|rk)_live_/.test(key)) throw new Error("That is not a live key: it must start with sk_live_ or rk_live_.");
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(key);

  // Every price first, then the database: a Stripe error leaves the plans as they were.
  const results = [];
  for (const plan of plans) {
    const price = await ensurePrice(stripe, plan, apply);
    results.push({ plan, price });
    const amount = `${(plan.price_cents / 100).toFixed(2)} ${plan.currency}/${plan.billing_interval}`;
    const state = price.created ? (apply ? "created" : "would be created") : "already in Stripe";
    console.log(`${plan.name.padEnd(8)} ${amount.padEnd(18)} ${state} ${price.id ?? ""}`);
  }
  if (!apply) return console.log("\nNothing was changed. Run again with --apply to do it.");

  // Kept from the first run only, so a second run can't replace the test IDs with live ones.
  if (!existsSync(backupFile)) {
    writeFileSync(backupFile, JSON.stringify(plans.map(({ id, slug, stripe_price_id }) => ({ id, slug, stripe_price_id })), null, 2));
  }
  for (const { plan, price } of results) await setPrice(plan.id, price.id);
  console.log(`\nDone: ${results.length} plans now use live prices. Previous IDs: ${backupFile}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`\nFailed: ${err.message}`);
    process.exit(1);
  });
}
