# The Silo: how it works, and how to open it

Finished deliveries move from Cloudflare R2 to AWS Glacier Deep Archive. Sold per TB a year ($89) on plans with
`silo_archive`. Rules and data: `20261210120000_silo.sql`. Engine: `core/services/silo.service.ts`.

## How it works

- **Archive:** check, upload every version, hash it, read its size back. Then one transaction switches the whole delivery
  over. Only then are the originals deleted. A failure before that leaves the delivery as it was.
- **Restore:** ask AWS to thaw (Bulk, up to 48 hours), copy back, compare SHA-256 and size, switch over, make new
  streaming copies, give the delivery its old status back. A copy that isn't the file is thrown away.
- **Worker:** `/api/cron/silo` works on three jobs at once, in batches (24 files or 256 MB, or one bigger file). A job is
  held by a lease; a killed run is picked up after 20 minutes. Suspended and deleted workspaces wait where they are.
- **Alerts:** a job that failed, keeps failing, hasn't thawed after 72 hours or runs for 7 days is emailed once to
  `EMAIL_REPLY_TO`, listed in admin, and keeps the worker's heartbeat red.
- **Rules:** capacity is what was bought. Restores are free up to half of it in a rolling year, then refused ("contact us").
  Glacier copies stay 180 days after a restore (its minimum charge) and count as used.
- **The add-on ends:** nothing new goes in; restores work for 90 days (emails at once, 30 and 7 days before, and at the
  end); then it's locked. **Nothing is ever deleted for non-payment:** a person decides.
- **Deleting:** only objects marked `deleting`: an archived project deleted by name, a kept copy after 180 days, an object
  whose file has been gone for 30 days, or an erased workspace.

## Opening it, in order

1. **Deploy**, then apply `20261210120000_silo.sql`, `20261211120000_silo_scale.sql`, `20261212120000_silo_billing.sql` and `20261213120000_silo_operations.sql`. Keep `SILO_ENABLED=false`.
2. **AWS**, with someone who knows it: a private bucket with encryption and versioning or deletion protection, a lifecycle
   rule that removes incomplete multipart uploads after 7 days, and a cost alarm. With versioning on, add a rule that
   expires old versions, or deleted objects go on costing. Pick the region with legal.
3. **IAM user** for this bucket only: `s3:PutObject`, `GetObject`, `DeleteObject`, `RestoreObject`,
   `AbortMultipartUpload`, and `ListBucket` (without it a missing object reads as "forbidden").
4. **Variables:** `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_SILO_BUCKET`, and
   `SILO_WEBHOOK_SECRET` (32+ characters). On staging first.
5. **Events:** the bucket's "Object Restore Completed" through EventBridge or SNS to `/api/silo/restore-webhook`, with the
   secret as Bearer token or Basic password. Optional: without it the worker looks once an hour.
6. **Schedule:** follow `scripts/scheduling/schedule-workers.sql` (run by hand, not a migration). It calls `/api/cron/silo`
   every minute and `/api/cron/notifications` every 5. Any other scheduler works too, but never two for one route. A 5 GB file must fit in
   `maxDuration` (300 s); raise it to 800 on Vercel Pro if the drill is slow.
7. **Drill on staging** with `SILO_ENABLED=true`: give a workspace 1 TB (below), archive a delivery with a 5 GB film, photos
   and several versions; wait; restore; play it; compare checksums; archive again; delete. Don't skip it: no test here
   talks to real AWS, R2 or Stream.
8. **Sell it:** a lawyer's check of the terms, `NEXT_PUBLIC_SILO_ON_SALE=true` and a new build, a test purchase, an
   increase, a decrease and a cancellation in Stripe test mode. In the Stripe portal, keep quantity changes off.

Give a workspace storage without selling it (an override is the total):

```sql
update workspace_features set features = features || '{"silo_tb": 1}' where workspace_id = '…';
```

## Testing on this machine, with Floci

```bash
docker run -d --name floci -p 127.0.0.1:4566:4566 -e FLOCI_SERVICES_S3_RESTORE_COMPLETION_DELAY_SECONDS=4 floci/floci:latest
FLOCI_RESTORE_DELAY=4 npm run test:silo
SILO_TEST_MB=1024 npm run test:silo
```

The real engine, the real AWS and R2 clients (both on Floci) and the real SQL in memory. Nothing hosted is touched, and the
two buckets it makes are deleted afterwards. Stream is left out. Checked with Floci 2.6.0.

Keep the port on 127.0.0.1 and leave the Docker socket out: Floci needs no password, and S3 doesn't need the socket.

`AWS_SILO_ENDPOINT=http://localhost:4566` makes the **app** use Floci. It's refused in production, and unless
`CLOUDFLARE_R2_ENDPOINT` and `NEXT_PUBLIC_SUPABASE_URL` are on this machine too: archiving deletes the originals, so with
hosted R2 the only copy left would be in a container. Floci doesn't replace the staging drill (step 7).

## Trying it by hand, all on this machine

```bash
npm run silo:up      # containers, database, test account, three projects, 1 TB of Silo storage
npm run silo:dev     # the app on http://localhost:3400, with the worker every 4 seconds
npm run silo:plan -- you@example.com 35mm 1   # give a local account a plan and TB (0 TB: it ended)
npm run silo:down    # stop, data kept.   npm run silo:reset deletes the local data
```

Needs Docker and ffmpeg. The sign-in is in `.silo-local/login.txt` (git-ignored). Thawing takes 20 seconds instead of
48 hours. Everything in `.env` is blanked for this app, so nothing hosted is touched and no email is sent; the one exception
is Stripe, and only with an `sk_test_` key. All ports are bound to 127.0.0.1. After a new migration, run `silo:up` again.
Videos play from storage, not through Stream.

## Looking after it

- **Admin → Plans & subscriptions** shows who uses it, failed jobs, and when the worker last ran.
- Jobs that need a look: `select * from silo_jobs where state = 'failed' or attempts > 5 order by created_at desc;`
- **Compared with AWS** once a day, by itself: the whole bucket's list against the database. What differs is emailed once
  to `EMAIL_REPLY_TO`, listed in admin and keeps the heartbeat red until it's solved. It never deletes anything.
  - *missing*: recorded but not in the bucket. Serious: stop deletions, look for it in the bucket's old versions.
  - *lost*: an archived version without a record. Serious: look for its key in the bucket before anything else.
  - *size*: not the file that was archived. Serious. *class*: stored in a dearer or other class than recorded.
  - *extra*: in the bucket but not recorded, so it's only costing. Check its key here, then delete it in AWS by hand.
  - Hundreds missing at once is almost always the wrong bucket or account in the variables.
- **The worker stopped:** if it hasn't finished a run for 30 minutes, the notifications job emails you, once a day.
  If both have stopped, nobody is told: an outside uptime check on the scheduler is worth having.
- **Who did what:** owners and admins see it on the Silo page; `silo_events` keeps it until the workspace is erased.
- **A deleted project's covers and thumbnails** leave R2 an hour later, unless something else in the workspace shows them.
- **Switching it off** (`SILO_ENABLED=false`) stops everything at once; jobs go on where they were when it's back on.
- **Never** change `silo_objects` or `raw_file_url` by hand, or delete from the bucket: these rows are the only map of it.

## Billing of the add-on

- **Cancel and renew** are on the Silo page, for the owner, on any plan and even when The Silo isn't sold. It ends with
  the paid year. While a payment is failing, cancelling ends it at once and Stripe stops collecting.
- **Lowering** works on any plan too, down to what's archived and to twice what was restored in the last 12 months.
  The Stripe portal doesn't know these rules: keep quantity changes off there.
- **Storage we gave** (the `silo_tb` override) is the total: buying is closed while it's set, paying less and
  cancelling aren't. Removing an override has no 90 days: tell the studio first.
- **Emails** (daily, with the other billing emails): payment failed, renewal 7 days before, cancelled, ended, locked.
- An add-on at 0 TB counts as ended. Invoices and analytics name it "The Silo".
