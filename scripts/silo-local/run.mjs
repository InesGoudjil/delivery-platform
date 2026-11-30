/**
 * The whole app on this machine, to try The Silo by hand: local Supabase, Floci as R2 and as AWS.
 * Nothing hosted is read or written, except Stripe in test mode when a purchase is tried.
 *   npm run silo:up      start the containers, build the database, add a test account and projects
 *   npm run silo:dev     the app on http://localhost:3400, and The Silo's worker
 *   npm run silo:plan -- you@example.com [super8|16mm|35mm|70mm] [TB]   give a local account a plan and Silo storage
 *   npm run silo:down    stop (data kept)      npm run silo:reset   delete the local data
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIR = path.join(ROOT, ".silo-local");
const require = createRequire(path.join(ROOT, "package.json"));
const APP = "http://localhost:3400";
/** Browsers count these as two sites, and the uploads go to a third. */
const ORIGINS = [APP, "http://127.0.0.1:3400"];
const S3 = "http://127.0.0.1:4570";
const BUCKETS = { silo: "silo-local", public: "r2-public-local", private: "r2-private-local" };
const NETWORK = "silo-local";
const FLOCI = "silo-local-floci";
const LOGIN = path.join(DIR, "login.txt");
const THAW_SECONDS = 20;

const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
const quiet = (cmd, args) => {
  try {
    return run(cmd, args);
  } catch {
    return null;
  }
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const supabase = (...args) => run("npx", ["--yes", "supabase@3.4.0", ...args, "--workdir", DIR], { maxBuffer: 1e8, env: { ...process.env, SUPABASE_PROJECT_ID: "" } });
const secrets = () => {
  const file = path.join(DIR, "secrets.json");
  if (!fs.existsSync(file)) {
    const secret = () => randomBytes(24).toString("hex");
    fs.writeFileSync(file, JSON.stringify({ cron: secret(), webhook: secret(), access: secret(), password: `Silo-${randomBytes(9).toString("base64url")}1!` }), { mode: 0o600 });
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
const status = () =>
  Object.fromEntries([...supabase("status", "-o", "env").matchAll(/^([A-Z_]+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]));

function s3() {
  const sdk = require("@aws-sdk/client-s3");
  return { sdk, client: new sdk.S3Client({ region: "us-east-1", endpoint: S3, forcePathStyle: true, credentials: { accessKeyId: "test", secretAccessKey: "test" } }) };
}

/** The app's whole environment: what it needs here, and everything else from .env blanked. */
function appEnv() {
  const st = status();
  const s = secrets();
  const blank = {};
  for (const file of [".env", ".env.local", ".env.development", ".env.development.local"]) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) continue;
    for (const [, key, value] of fs.readFileSync(full, "utf8").matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][\w-]*)[ \t]*=[ \t]*(.*)$/gm)) {
      // A switch is off; the app refuses an empty one.
      blank[key] = /^["']?(true|false)["']?\s*(#.*)?$/i.test(value) ? "false" : "";
    }
  }
  const dotenv = fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "";
  const stripe = dotenv.match(/^STRIPE_SECRET_KEY=["']?(sk_test_[^"'\s]+)/m)?.[1] ?? "";
  const env = {
    ...process.env,
    ...blank,
    NODE_ENV: "development",
    NEXT_PUBLIC_SUPABASE_URL: st.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: st.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: st.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_APP_URL: APP,
    DELIVERY_ACCESS_SECRET: s.access,
    ADMIN_MFA_OPTIONAL: "true",
    STORAGE_PROVIDER: "cloudflare",
    CLOUDFLARE_R2_ENDPOINT: S3,
    CLOUDFLARE_R2_ACCESS_KEY_ID: "test",
    CLOUDFLARE_R2_SECRET_ACCESS_KEY: "test",
    CLOUDFLARE_R2_PUBLIC_BUCKET: BUCKETS.public,
    CLOUDFLARE_R2_PRIVATE_BUCKET: BUCKETS.private,
    CLOUDFLARE_R2_PUBLIC_DOMAIN: `${S3}/${BUCKETS.public}`,
    NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN: `${S3}/${BUCKETS.public}`,
    SILO_ENABLED: "true",
    NEXT_PUBLIC_SILO_ON_SALE: "true",
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
    AWS_S3_SILO_BUCKET: BUCKETS.silo,
    AWS_SILO_STORAGE_CLASS: "DEEP_ARCHIVE",
    AWS_SILO_ENDPOINT: S3,
    SILO_WEBHOOK_SECRET: s.webhook,
    CRON_SECRET: s.cron,
    STRIPE_SECRET_KEY: stripe,
    WAITLIST_OVERRIDE: "off",
    NEXT_DIST_DIR: ".silo-local/next",
    // Left over in the shell they would reach real AWS.
    AWS_SESSION_TOKEN: "",
    AWS_PROFILE: "",
  };
  // The last word: nothing here may point anywhere else.
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "CLOUDFLARE_R2_ENDPOINT", "AWS_SILO_ENDPOINT"]) {
    if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(env[key] ?? "")) throw new Error(`${key} isn't on this machine: stopped.`);
  }
  return env;
}

async function up() {
  fs.mkdirSync(path.join(DIR, "supabase/migrations"), { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "config.toml"), path.join(DIR, "supabase/config.toml"));
  for (const file of fs.readdirSync(path.join(ROOT, "supabase/migrations"))) {
    if (file.endsWith(".sql")) fs.copyFileSync(path.join(ROOT, "supabase/migrations", file), path.join(DIR, "supabase/migrations", file));
  }
  // Every port is bound to this machine only: these services have no real passwords.
  if (!quiet("docker", ["network", "inspect", NETWORK])) {
    run("docker", ["network", "create", "-o", "com.docker.network.bridge.host_binding_ipv4=127.0.0.1", NETWORK]);
  }
  console.log("Starting Supabase (the first time downloads its images)...");
  supabase("start", "--network-id", NETWORK, "-x", "realtime,storage-api,imgproxy,studio,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit");
  supabase("migration", "up", "--local");
  if (!quiet("docker", ["start", FLOCI])) {
    run("docker", ["run", "-d", "--name", FLOCI, "-p", "127.0.0.1:4570:4566", "-v", `${FLOCI}:/app/data`, "-e", `FLOCI_SERVICES_S3_RESTORE_COMPLETION_DELAY_SECONDS=${THAW_SECONDS}`, "floci/floci:latest"]);
  }
  for (let i = 0; i < 60 && !(await fetch(`${S3}/_floci/health`).then((r) => r.ok, () => false)); i++) await wait(1000);
  const { sdk, client } = s3();
  await prepareBuckets(sdk, client);
  await seed(sdk, client);
  console.log(`\nReady. Next: npm run silo:dev, then open ${APP}/login\nThe test account is in .silo-local/login.txt`);
}

async function prepareBuckets(sdk, client) {
  for (const Bucket of Object.values(BUCKETS)) {
    await client.send(new sdk.CreateBucketCommand({ Bucket })).catch(() => undefined);
    await client.send(new sdk.PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: ORIGINS, AllowedMethods: ["GET", "PUT", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"] }] } }));
  }
}

const PLANS = [
  ["Super 8", "starter", 0, { storage_gb: 10, client_links: 2, share_links_per_delivery: 1, team_seats: 1, silo_archive: false }],
  ["16mm", "basic", 1400, { storage_gb: 500, client_links: -1, share_links_per_delivery: -1, team_seats: 1, silo_archive: true }],
  ["35mm", "pro", 3500, { storage_gb: 1024, client_links: -1, share_links_per_delivery: -1, team_seats: 1, silo_archive: true, branding: true, white_label: true }],
  ["70mm", "studio", 7200, { storage_gb: 3072, client_links: -1, share_links_per_delivery: -1, team_seats: 5, silo_archive: true, branding: true, white_label: true }],
];

async function seed(sdk, client) {
  const st = status();
  const { createClient } = require("@supabase/supabase-js");
  const db = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const ok = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  const base = { portfolio_videos: -1, watermark: true, password_protected: true, extended_link_expiry: true, download_notifications: true, whatsapp_delivery: false, priority_support: false, languages: ["en"] };
  for (const [i, [name, slug, price_cents, features]] of PLANS.entries()) {
    ok(await db.from("plans").upsert({ name, slug, price_cents, currency: "USD", billing_interval: "month", sort_order: i + 1, is_active: true, features: { ...base, ...features } }, { onConflict: "slug" }));
  }

  const email = "owner@silo.test";
  const { password } = secrets();
  let user = ok(await db.auth.admin.listUsers()).users.find((u) => u.email === email);
  if (!user) user = ok(await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Sara Filmmaker" } })).user;
  fs.writeFileSync(LOGIN, `Only for the local setup on ${APP}\n\nEmail:    ${email}\nPassword: ${password}\n`, { mode: 0o600 });

  // A local account that no one signs up for: its terms count as read.
  const terms = fs.readFileSync(path.join(ROOT, "lib/legal/terms.ts"), "utf8").match(/TERMS_VERSION = "([^"]+)"/)?.[1] ?? null;
  ok(await db.from("user_profiles").update({ terms_version: terms, terms_accepted_at: new Date().toISOString() }).eq("id", user.id));

  let workspace = ok(await db.from("workspaces").select("id, slug").eq("owner_id", user.id))[0];
  if (!workspace) {
    workspace = ok(await db.from("workspaces").insert({ owner_id: user.id, brand_name: "Sara Films", slug: "sara-films" }).select("id, slug"))[0];
    ok(await db.from("workspace_members").insert({ workspace_id: workspace.id, user_id: user.id, role: "owner" }));
  }
  ok(await db.from("workspaces").update({ brand_name: "Sara Films" }).eq("id", workspace.id));
  const plan = ok(await db.from("plans").select("id").eq("slug", "pro").single());
  const sub = ok(await db.from("subscriptions").select("id").eq("workspace_id", workspace.id))[0];
  const paid = { plan_id: plan.id, status: "active", current_period_end: new Date(Date.now() + 300 * 864e5).toISOString() };
  if (sub) ok(await db.from("subscriptions").update(paid).eq("id", sub.id));
  else ok(await db.from("subscriptions").insert({ workspace_id: workspace.id, currency: "USD", ...paid }));
  // 1 TB of Silo storage, given as an admin would.
  ok(await db.from("workspace_features").upsert({ workspace_id: workspace.id, features: { silo_tb: 1 } }, { onConflict: "workspace_id" }));

  if (ok(await db.from("deliveries").select("id").eq("workspace_id", workspace.id)).length > 0) return;
  for (const [title, status_, files] of [
    ["Desert Commercial", "approved", [["Hero film", 12, 2], ["Teaser", 5, 1], ["Poster still", 0, 1]]],
    ["Dubai Wedding", "approved", [["Ceremony", 8, 1], ["Highlights", 4, 2]]],
    ["Boxing Event", "in_review", [["Main event", 6, 1]]],
  ]) {
    const delivery = ok(await db.from("deliveries").insert({ workspace_id: workspace.id, title, status: status_, share_token: randomBytes(12).toString("hex") }).select("id"))[0];
    for (const [order, [name, seconds, versions]] of files.entries()) {
      const still = seconds === 0;
      const asset = ok(await db.from("assets").insert({ workspace_id: workspace.id, delivery_id: delivery.id, title: name, type: still ? "photo_gallery" : "video", sort_order: order }).select("id"))[0];
      for (let v = 1; v <= versions; v++) {
        const body = still ? fs.readFileSync(path.join(ROOT, "public/images/hero.jpg")) : film(`${title} - ${name} v${v}`, seconds);
        const key = `private/workspaces/${workspace.id}/deliveries/${delivery.id}/assets/${asset.id}/v${v}/${name.toLowerCase().replace(/\s+/g, "-")}.${still ? "jpg" : "mp4"}`;
        await client.send(new sdk.PutObjectCommand({ Bucket: BUCKETS.private, Key: key, Body: body, ContentType: still ? "image/jpeg" : "video/mp4" }));
        ok(await db.from("asset_versions").insert({ asset_id: asset.id, version_number: v, label: `V${v}`, raw_file_url: key, thumbnail_url: still ? key : null, file_size_bytes: body.length, duration_seconds: seconds || null, transcoding_status: "ready", is_active_version: v === versions }));
      }
    }
    console.log(`Added project: ${title}`);
  }
}

/** A small test film; every one is different. */
function film(name, seconds) {
  const out = path.join(DIR, "film.mp4");
  const hue = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  const made = quiet("ffmpeg", ["-y", "-f", "lavfi", "-i", `testsrc2=size=1280x720:rate=25:duration=${seconds}`, "-vf", `hue=h=${hue}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
  if (made === null) throw new Error("ffmpeg is needed for the test films.");
  return fs.readFileSync(out);
}

function dev() {
  const env = appEnv();
  // Next rewrites next-env.d.ts for this build folder; the tracked one is put back.
  const envFile = path.join(ROOT, "next-env.d.ts");
  const tracked = fs.readFileSync(envFile);
  const next = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "dev", "-p", "3400", "-H", "127.0.0.1"], { cwd: ROOT, env, stdio: "inherit" });
  const restore = () => fs.writeFileSync(envFile, tracked);
  setTimeout(restore, 15_000).unref();
  let stopping = false;
  const stop = () => {
    stopping = true;
    restore();
    next.kill("SIGTERM");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  next.on("exit", (code) => {
    restore();
    process.exit(stopping ? 0 : code ?? 1);
  });

  // The scheduler: every 4 seconds instead of every 5 minutes. And AWS's event, once a file has thawed.
  const { sdk, client } = s3();
  prepareBuckets(sdk, client).catch((err) => console.error("[silo] Floci isn't ready:", err.message));
  const told = new Set();
  const tick = async () => {
    try {
      const keys = [];
      for (let token, more = true; more; ) {
        const page = await client.send(new sdk.ListObjectsV2Command({ Bucket: BUCKETS.silo, ContinuationToken: token }));
        keys.push(...(page.Contents ?? []).map((object) => object.Key));
        token = page.NextContinuationToken;
        more = Boolean(token);
      }
      for (const Key of keys) {
        const { Restore } = await client.send(new sdk.HeadObjectCommand({ Bucket: BUCKETS.silo, Key }));
        if (!Restore?.includes('ongoing-request="false"')) told.delete(Key);
        else if (!told.has(Key)) {
          const event = { Records: [{ eventName: "ObjectRestore:Completed", s3: { bucket: { name: BUCKETS.silo }, object: { key: encodeURIComponent(Key) } } }] };
          const res = await fetch(`${APP}/api/silo/restore-webhook`, { method: "POST", headers: { authorization: `Bearer ${env.SILO_WEBHOOK_SECRET}`, "content-type": "application/json" }, body: JSON.stringify(event) });
          if (res.ok) told.add(Key);
        }
      }
      const res = await fetch(`${APP}/api/cron/silo`, { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
      const result = await res.json().catch(() => ({}));
      if (result.steps || result.deleted || !res.ok) console.log("[silo worker]", res.status, JSON.stringify(result));
    } catch {
      // The app is still starting.
    }
    if (!stopping) setTimeout(tick, 4000);
  };
  setTimeout(tick, 8000);
}

/** Gives every workspace a local account owns a plan and Silo storage, as if both were paid. 0 TB: it ended. */
async function plan(email, name = "35mm", tbText = "1") {
  const slug = { super8: "starter", "16mm": "basic", "35mm": "pro", "70mm": "studio" }[name];
  const tb = Number(tbText);
  if (!email?.includes("@") || !slug || !Number.isInteger(tb) || tb < 0 || tb > 50) {
    throw new Error("Use: npm run silo:plan -- <email> [super8|16mm|35mm|70mm] [TB, 0 to 50]");
  }
  const st = status();
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(st.API_URL ?? "")) throw new Error("The local database isn't running: npm run silo:up");
  const { createClient } = require("@supabase/supabase-js");
  const db = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const ok = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  const user = ok(await db.auth.admin.listUsers({ perPage: 1000 })).users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) throw new Error(`No local account with ${email}. Sign up on ${APP}/signup first.`);
  const planRow = ok(await db.from("plans").select("id").eq("slug", slug).single());
  for (const workspace of ok(await db.from("workspaces").select("id, slug").eq("owner_id", user.id))) {
    const paid = { plan_id: planRow.id, status: "active", current_period_end: new Date(Date.now() + 300 * 864e5).toISOString() };
    const sub = ok(await db.from("subscriptions").select("id").eq("workspace_id", workspace.id))[0];
    if (sub) ok(await db.from("subscriptions").update(paid).eq("id", sub.id));
    else ok(await db.from("subscriptions").insert({ workspace_id: workspace.id, currency: "USD", ...paid }));
    // An add-on row, like a real purchase. A silo_tb override would win over it.
    const feature = ok(await db.from("workspace_features").select("features").eq("workspace_id", workspace.id))[0];
    if (feature?.features && "silo_tb" in feature.features) {
      const { silo_tb: _given, ...features } = feature.features;
      ok(await db.from("workspace_features").update({ features }).eq("workspace_id", workspace.id));
    }
    const addon = { stripe_subscription_id: `sub_local_${workspace.id}`, workspace_id: workspace.id, kind: "silo" };
    const had = ok(await db.from("workspace_addons").select("silo_tb").eq("stripe_subscription_id", addon.stripe_subscription_id))[0];
    if (tb > 0) ok(await db.from("workspace_addons").upsert({ ...addon, silo_tb: tb, status: "active" }, { onConflict: "stripe_subscription_id" }));
    else if (had) ok(await db.from("workspace_addons").update({ status: "canceled" }).eq("stripe_subscription_id", addon.stripe_subscription_id));
    const [usage] = ok(await db.rpc("silo_usage", { p_workspace: workspace.id }));
    console.log(`${workspace.slug}: ${name}, ${usage.capacity_bytes / 1024 ** 4} TB of Silo storage`);
  }
}

const commands = {
  plan: () => plan(...process.argv.slice(3)),
  up,
  dev,
  down: () => {
    supabase("stop");
    quiet("docker", ["stop", FLOCI]);
    console.log("Stopped. The data is kept.");
  },
  reset: () => {
    supabase("stop", "--no-backup");
    quiet("docker", ["rm", "-f", FLOCI]);
    quiet("docker", ["volume", "rm", FLOCI]);
    console.log("Local data deleted. npm run silo:up builds it again.");
  },
};
const command = commands[process.argv[2]];
if (!command) {
  console.error("Use: up, dev, down or reset");
  process.exit(1);
}
await command();
