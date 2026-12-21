# Philippine case translator (Gemini version)

Translates Philippine court decisions from English to Tagalog, Ilocano, Cebuano (Bisaya), Hiligaynon, Bikol, Waray, Kapampangan or Pangasinan, section by section, side by side. Hard English legal words are underlined, and hovering one shows a plain-English meaning and simpler English words.

It uses Google Gemini's free tier (model `gemini-3.8-flash`). Your API key stays hidden inside a Netlify Function (`netlify/functions/gemini.mjs`). It is never put in the page.

## 1. Get a free Gemini API key
1. Go to https://aistudio.google.com/apikey and sign in with a Google account.
2. Click **Create API key**, then copy the key. Don't add billing if you want to stay on the free tier.

## 2. Put the files on GitHub
1. Make a new repository on https://github.com/new (it can be private).
2. Click **uploading an existing file** and drag in everything from this folder: `public`, `netlify`, `netlify.toml`, `package.json`, `README.md`. Commit.

## 3. Deploy on Netlify
1. On https://app.netlify.com, click **Add new site > Import an existing project**, choose GitHub and pick the repository.
2. Leave the build settings as they are (netlify.toml sets them) and click **Deploy**.
3. Go to **Site configuration > Environment variables > Add a variable**. Key: `GEMINI_API_KEY`, value: your key. Save.
4. Go to **Deploys > Trigger deploy > Deploy site** so the key takes effect.
5. Open your site's address and translate a short case to test.

Note: Netlify's drag-and-drop deploy does not run the function, so use GitHub (or the Netlify CLI: `npm i -g netlify-cli`, then `netlify deploy --prod` in this folder).

## Limits and privacy
- The free tier has per-minute and per-day limits for your whole site. You can see yours at https://aistudio.google.com/rate-limit. When a limit is reached, the page waits and retries, then asks you to try later.
- On the free tier, Google may use what is sent to improve its products. Don't paste confidential material.
- To change the model, add an environment variable `GEMINI_MODEL` (for example `gemini-3.6-flash`).
- Opening `public/index.html` straight from your computer won't translate. It has to run on Netlify, or locally with `netlify dev`.
