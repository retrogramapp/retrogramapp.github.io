# Retrogram

*Time to Rewind*

A 2014-style photo-sharing app: square photos, retro filters, double-tap to like, comments, profiles and following.

- **Frontend:** plain HTML, CSS and JavaScript. No build step and nothing to install.
- **Backend:** [Supabase](https://supabase.com) (free tier) for accounts, the database and photo storage.
- **Hosting:** GitHub Pages (free), or any static host.

## What's in here

```
index.html            the page shell (top bar, tab bar)
css/style.css         all the styling
js/config.js          ← your settings: app name + Supabase keys
js/app.js             screens: feed, explore, upload, profile, post, login
js/filters.js         the photo filters
js/api-supabase.js    talks to Supabase (live mode)
js/api-demo.js        fake backend in your browser (demo mode)
supabase/schema.sql   database tables + security rules (run once)
img/icon.svg          app icon
```

---

## Step 1: Try it in demo mode (5 minutes)

With no keys in `js/config.js`, the app runs in **demo mode**. Everything is saved only in your browser, with three sample accounts.
Log in as `sunny.days@demo.local` with password `demo`, or sign up.

The page has to be served by a web server; double-clicking `index.html` won't work. Pick one:

- **VS Code:** install the "Live Server" extension, right-click `index.html`, then choose **Open with Live Server**.
- **Terminal:** in this folder, run `python -m http.server 8000`, then open http://localhost:8000

## Step 2: Set up Supabase (15 minutes)

1. Go to **supabase.com**, sign up, and click **New project**. Pick any name and a strong database password, and choose the region closest to you (East US).
2. When it's ready, open **SQL Editor**, then **New query**. Paste in all of `supabase/schema.sql` and click **Run**. You should see "Success. No rows returned."
3. Go to **Project Settings**, then **API** (it may be called **API Keys**). Copy:
   - the **Project URL** (looks like `https://abcd1234.supabase.co`)
   - the **anon / publishable key** (a long string; either kind works)
4. Paste them into `js/config.js`:
   ```js
   export const SUPABASE_URL = 'https://abcd1234.supabase.co';
   export const SUPABASE_ANON_KEY = 'eyJhbGci...';
   ```
   This key is meant to be public. Your data is protected by the security rules in `schema.sql`.
   **Never** put the `service_role` / secret key in this app.
5. Reload the app. The yellow "Demo mode" bar should be gone. Sign up for real.

### Email confirmation
By default Supabase makes new users click a link in an email before they can log in.

- Supabase's built-in email sender only allows a few emails per hour, so it's for testing only. Before you invite lots of people, add your own email sender under **Authentication**, then **Emails**, then **SMTP Settings**. Resend and Brevo both have free plans.
- To skip confirmation while you test: open **Authentication**, then **Sign In / Providers**, then **Email**, and turn off **Confirm email**.

## Step 3: Put it online with GitHub Pages

1. Create a new **public** repository on GitHub (for example, `retrogram`).
2. Upload every file and folder from this project. Keep the same structure, with `index.html` at the top level.
3. In the repo, open **Settings**, then **Pages**. Under **Source**, choose **Deploy from a branch**, then **main** and **/ (root)**, and click **Save**.
4. In a minute or two your app is live at `https://YOUR-USERNAME.github.io/retrogram/`.
5. Back in Supabase, open **Authentication**, then **URL Configuration**:
   - Set **Site URL** to your GitHub Pages address.
   - Add the same address under **Redirect URLs**.
   This makes the confirmation emails link back to your app.

**Custom domain (optional):** you can serve it from a subdomain you own, such as `retrogram.yourdomain.com`.
In GitHub, set the domain under **Settings**, then **Pages**, then **Custom domain**.
At your domain provider, add a `CNAME` record pointing to `YOUR-USERNAME.github.io`.
Then update the Supabase URLs to match.

## Step 4: Put it on your iPhone home screen

1. On your iPhone, open your app's address in **Safari** (it has to be Safari).
2. Tap the **Share** button, then **Add to Home Screen**. If you see an **Open as Web App** switch, leave it on.
3. Tap **Add**. Retrogram now has its own icon and opens full screen, with no Safari bars.

It needs the live version from Steps 2 and 3. In demo mode, posts only live on that one phone.

## Changing things

- **Logo:** the script "Retrogram" logo is the picture `img/wordmark.png` (white letters on a transparent background); swap that file to change it. The app gives it a silver shine.
- **Name and tagline:** edit `APP_NAME` and `TAGLINE` in `js/config.js` (used for the browser tab and screen readers). Also change the `<title>` and the logo text in `index.html` so they don't flash the old name while the page loads.
- **Colors and light/dark mode:** every color is a variable at the top of `css/style.css`. The first block is light mode; the `html[data-theme="dark"]` block is dark mode. The app follows the phone's setting by default, and users can pick Auto, Light or Dark under Edit Profile → Appearance.
- **Filters:** `js/filters.js`. Each filter is a mix of brightness, contrast, saturation, warmth, fade, tint and vignette, so you can tweak them or add your own.

## Before you open it to the public

Strangers uploading photos brings real responsibilities. Before you share it beyond friends:

- **Reporting and moderation.** Add a "Report" button and a way for you to delete posts and ban accounts. As the project owner, you can already delete anything from the Supabase dashboard.
- **Privacy Policy and Terms of Use** pages. You collect emails and photos, so you need to say how you handle them.
- **Age limit.** Social apps generally require users to be 13 or older (that's the US COPPA rule).
- **Free-tier limits.** Supabase's free plan gives you about 1 GB of photo storage, and it pauses projects after a week with no activity. Check their pricing page for current numbers.

## Ideas for v2

- Activity tab ("sunny.days liked your photo")
- Video posts (15 seconds, like 2014)
- Hashtag pages, and tagging people in photos
- Private accounts with follow requests
- Infinite scroll on the feed
- Turn it into an installable phone app (PWA)
