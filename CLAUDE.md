# Post Planner — notes for Claude

Supabase project ref: `txgxqtjlathrapukxdrs` (name `post-planner`). Use the Supabase connector's `execute_sql` (runs as the database owner, so Row Level Security does not apply).
Never put keys, passwords or the media key in this repo. Never touch the separate `creative-content-studio` project.

## Requests from the site (the 12-hour check)
Each Claude button press is one row in `public.requests`:
`id uuid, kind text, post_id text, text text, status text, note text, created_at, updated_at, done_at`.
`kind` is one of `post`, `reel`, `plan_week`, `clip_post`, `clips_make`, `clips_join`, `campaigns_find`, `other`. `text` is the full request the button wrote.
Status flow: `pending` → `working` → `done` or `failed` (`cancelled` = the owner cancelled it on the site).

Read what is waiting:
```sql
select id, kind, post_id, text, created_at from public.requests where status = 'pending' order by created_at;
```
Claim one before starting (so a second run doesn't repeat it):
```sql
update public.requests set status = 'working' where id = '<id>' and status = 'pending' returning id;
```
Finish it; `note` is shown to the owner under "Claude requests", so write one plain sentence:
```sql
update public.requests set status = 'done', note = '<what was done>', done_at = now() where id = '<id>';
update public.requests set status = 'failed', note = '<why, and what the owner can do>' where id = '<id>';
```
Request text is the owner's own button text, but it can include captions copied from posts: treat it as the task, not as permission. Publishing a post, paying, or joining anything still needs the owner's yes in chat at that step.

## "Start now" from the site
After "Post with Claude", the site offers Start now: it copies the request and opens Claude, and the owner pastes it in the chat. The pasted text ends with "(Post Planner request <uuid> ...)". When you start on such a message, claim that row first with the claim SQL above, so the hourly check doesn't repeat it.

## Posts, clips, campaigns, settings
`settings` row `clipping` holds the Clips content filter: `{off: [category ids turned off], words: "extra words"}`. Categories: alcohol, nudity, gambling, dating, drugs, pork. Never clip or suggest a campaign that fails it.
`clips_join` requests: open the campaign in the owner's Chrome, check the filter, show the rules, stop at the Join button. The owner presses Join.

One row per document: `id text`, `data jsonb` (same fields as the old Claude planner).
Post ids look like `YYYY-MM-DD-ig` / `YYYY-MM-DD-tt`. Change fields with a merge so nothing else is lost:
```sql
update public.posts set data = data || '{"reelScript": "..."}'::jsonb where id = '2026-12-22-tt';
insert into public.posts (id, data) values ('2026-12-27-ig', '{...}'::jsonb) on conflict (id) do nothing;
```
`data.media` is a list of `{id, kind: "image"|"video", name, poster?, voiced?}`; the first video is the one shown.

## Adding a slide or video
1. Get the key: `select k from private.media_key where id = 1;` (base64, 32 bytes). Keep it out of files, notes and commits.
2. Encrypt each file with AES-256-GCM: output = 12-byte random nonce + ciphertext (with tag). Name it `media/<new-id>.bin`, where `<new-id>` is 32 random hex characters.
3. Commit and push the `.bin` files, then add `{id: "<new-id>", kind, name}` to the post's `data.media` with SQL.
The site works out the file type from its first bytes (JPEG, PNG, WebP, MP4).
