# Investment committee portal

A private portal for the investment committee: a deal pipeline with blind investor scoring, deal detail pages, an AI-assisted deal intake, and a daily industry news section.

## How it fits together

| Part | What it does | Where it runs |
|---|---|---|
| `index.html`, `assets/` | The portal pages | GitHub Pages (static) |
| Supabase | Accounts, invite list, deals, scores, news, row-level security | Supabase (hosted Postgres) |
| `supabase/functions/extract-deal` | Reads pasted listings and finds the company name | Supabase Edge Function |
| `scripts/fetch-news.mjs` | Pulls headlines and summarises them each weekday | GitHub Actions (scheduled) |

The browser never holds a secret. The only key in the frontend is Supabase's public anon key, which is safe to publish because row-level security protects the data. The Anthropic key and the Supabase service role key live only in Supabase secrets and GitHub secrets.

## What committee members experience

1. An admin adds their email to the invite list.
2. They sign in with an email link (or Google, if enabled). Anyone not invited is refused at the database level.
3. They complete their profile.
4. An admin approves them, and they see the pipeline.
5. Scores stay private until every approved member has submitted. Then everyone's scores and the recommendation are revealed.

## One-time setup

### 1. Create the Supabase project

1. Create a free project at supabase.com. Note the **Project URL** and the **anon public** key (Project Settings > API).
2. Open **SQL editor**, paste the contents of `supabase/migrations/0001_schema.sql`, and run it once.
3. Under **Authentication > URL Configuration**, set:
   - **Site URL** to your GitHub Pages address, for example `https://YOUR-USER.github.io/deal-portal/`
   - **Redirect URLs** to the same address.
4. Under **Authentication > Providers**, keep Email enabled. Optionally enable Google (you'll need a Google Cloud OAuth client; Supabase's Google provider page walks through it). The Google button on the sign-in page does nothing until this is enabled.
5. For production use, configure custom SMTP under **Authentication > SMTP settings**. Supabase's built-in email is limited and meant for testing.

### 2. Make yourself the first admin

In the SQL editor, run this with your own email (lower case):

```sql
insert into public.invites (email) values ('you@example.com');
```

Then open the portal, sign in with that email, and complete your profile. Finally, promote yourself:

```sql
update public.members
set status = 'approved', is_admin = true
where email = 'you@example.com';
```

From then on, add other committee members from the **Admin** page. Their invite is what lets them create an account.

### 3. Connect the frontend

Edit `assets/config.js` and paste your Project URL and anon key.

### 4. Deploy the AI extraction function

Install the Supabase CLI, then from this folder:

```bash
supabase login
supabase link --project-ref YOUR-PROJECT-REF
supabase secrets set ANTHROPIC_API_KEY=your-anthropic-key
supabase functions deploy extract-deal
```

The function checks that the caller is an approved member, so keep JWT verification on (the default).

### 5. Set the GitHub secrets for the news job

In the repository, go to **Settings > Secrets and variables > Actions** and add:

- `ANTHROPIC_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (from Project Settings > API; this key bypasses security rules, so never put it in the frontend)

Then run the **Daily industry news** workflow once from the Actions tab to check it.

### 6. Turn on GitHub Pages

Go to **Settings > Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`. The portal will be live at the address shown there.

GitHub Pages on a private repository needs a paid GitHub plan. The repository itself can be public, because it contains no secrets and all data sits in Supabase behind row-level security. If you want the repository private, use Cloudflare Pages or Netlify, which both deploy from GitHub for free.

## Changing things

- **Scoring factors and weights:** the `FACTORS` list at the top of `assets/app.js`.
- **Decision thresholds** (pursue and pass levels, debt coverage minimum, disagreement flag): the Admin page.
- **News topics:** `scripts/news-queries.json`.
- **Investment sectors shown on profiles:** the `INDUSTRIES` list in `assets/app.js`.

## Known limits

- **News summaries are based on headlines only.** The job does not open the articles.
- **Google News feeds** are used for headlines. They are fine for a committee tool, but if you want more reliable coverage later, a paid news API can replace the feed step.
- **Stage history is not tracked.** The stage field shows the current stage only.
- **Weekly email and Wednesday refresh** are not built yet.
