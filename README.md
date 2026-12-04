# Off Retail: how to make it live

This folder is the whole of Off Retail: the website (which also installs on phones like an app) and the robot that refreshes the deals every 6 hours. Hosting it on GitHub Pages is free. The only thing you pay for is your domain name.

```
site/                  the website people see
  data/deals.json      the deals (rewritten automatically)
  data/codes.json      the discount codes (rewritten automatically)
  data/history.json    each product's price over the last 90 days (builds up automatically)
config/settings.json   minimum discount, which shop goes in which section
config/manual-deals.json  deals you add by hand (non-Awin brands, holidays, phone plans)
config/manual-codes.json  codes you add by hand
scripts/update-deals.mjs  the robot that fetches deals
.github/workflows/     the schedule that runs the robot and publishes the site
```

Right now the site shows **sample deals**, with a note saying so. They're replaced automatically the first time a real feed is connected.

---

## Part 1: get the site online (about 30 minutes)

1. **Buy your domain.** Check `offretail.co.uk` (or `.com`) at any registrar such as Cloudflare, Namecheap or 123-reg. A .co.uk is usually around £10 a year. Also grab the same name on TikTok and Instagram.
2. **Make a free GitHub account** at github.com.
3. **Create a repository.** Click **New**, name it `offretail`, set it to **Public**, and click **Create repository**.
4. **Upload the files.** On the new repository page, click **uploading an existing file** and drag in *everything inside* this folder: `site`, `config`, `scripts`, `.github` and `README.md`. Click **Commit changes**.
   - On a Mac the `.github` folder is hidden. In Finder, press **Cmd + Shift + .** to show it before dragging.
   - Check that `.github/workflows/update-and-publish.yml` appears in the repository. Without it, nothing updates.
5. **Turn on publishing.** Go to **Settings → Pages**, and under **Source** choose **GitHub Actions**.
6. **Run it once.** Go to the **Actions** tab, click **Update deals and publish**, then **Run workflow**. After a minute or two you get a green tick. Your site is now live at `https://YOUR-USERNAME.github.io/offretail/`.
7. **Connect your domain.** In **Settings → Pages → Custom domain**, type your domain and save. GitHub shows the DNS records to add. Add them at your registrar, wait for the check to pass (minutes to a few hours), then tick **Enforce HTTPS**.

## Part 2: make it yours before you apply to brands

Brands look at your site before approving you, so do this before applying.

- Replace `hello@offretail.co.uk` with your real email in `site/index.html`, `site/about.html` and `site/privacy.html`. You can edit files directly on GitHub with the pencil icon.
- Fill in your name or business name and address at the bottom of `site/privacy.html`, and have the privacy page checked. It's a starting template.
- If you picked a different name, search and replace "Off Retail" in the `site` folder.

## Part 3: connect the real deals

Apply to the brands in your tracker using your live site's address. As approvals come in:

### Awin product feeds (most of your brands)

1. In Awin go to **Toolbox → Create-a-Feed**.
2. Tick the brands you've been approved for.
3. Choose format **CSV** and compression **gzip**, and include at least these columns: `aw_deep_link`, `product_name`, `aw_product_id`, `merchant_name`, `search_price`, `rrp_price`, `merchant_image_url`, `merchant_category`, `in_stock`, `currency`, `brand_name`. Leaving out `description` keeps the download small.
4. Copy the **download link** it gives you. It contains your secret key, so don't post it anywhere.
5. In GitHub go to **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `AWIN_FEEDS`
   - Value: the link. For several feeds, put one link per line. To force a feed into a section, start the line with the section name and a space, for example `beauty https://productdata.awin.com/…`. The sections are `beauty`, `fragrance`, `fashion`, `trainers`, `travel` and `phone`. Without a section name, shops are sorted using `config/settings.json`.
6. Run the workflow again from the **Actions** tab. The sample deals disappear and real ones appear.

### Awin discount codes

1. In Awin, create an API token at **ui.awin.com/awin-api**. Your publisher ID is the number shown next to your account name.
2. Add two more repository secrets: `AWIN_PUBLISHER_ID` and `AWIN_API_TOKEN`.
3. Codes from brands you've joined now appear in the Codes section and disappear when they expire.

### Brands on other networks (Partnerize, Rakuten, Impact, CJ, Expedia), holidays and phone plans

Open `config/manual-deals.json` on GitHub, copy the `example` block into the `deals` list, and paste in the affiliate link from that network. Use `price` and `was` for products, or `priceText` for things like "£10 a month". Every deal needs an `ends` date and disappears after it. Codes work the same way in `config/manual-codes.json`. Saving the file republishes the site.

### Settings you can change

`config/settings.json` controls:

- `minDiscountPercent`: how big a saving must be to show (20 by default)
- `maxDealsPerShop`: stops one huge shop flooding the site
- `shopSections`: which shop goes in which section

## Part 4: the app

**It's already an app.** On Android, Chrome offers **Add to home screen** or **Install**. On iPhone, open the site in Safari, tap **Share**, then **Add to Home Screen**. It opens full screen with its own icon. Tell your followers this in your bio and videos.

**App Store and Google Play (optional, later).** [PWABuilder](https://www.pwabuilder.com) can wrap this site into store packages.

- Google Play needs a developer account, which has a one-off fee.
- Apple needs the Apple Developer Program, which has a yearly fee. Apple also sometimes rejects apps that are mainly a website, so it's worth waiting until you have an audience and features like accounts or push alerts.
- Check both stores' current fees before signing up.

## Good to know

- **Price history.** Each run records every product's price, and the site draws a small 30-day price chart from it. The "Lowest in 30 days" label only appears once there are at least 14 days of history, so it shows up about two weeks after you go live.

- **The update schedule.** The deals refresh at 00:17, 06:17, 12:17 and 18:17 UK time in winter (an hour later in summer), whenever you change a file, and whenever you press **Run workflow**. To change the timing, edit the `cron` line in `.github/workflows/update-and-publish.yml`.
- **If a feed breaks,** the robot keeps the previous deals rather than emptying the site. The failed run shows a red cross on the Actions tab.
- **Disclosure.** The site already says it earns commission (on the deals list, in the footer and on the About page). Keep that wording if you redesign. UK advertising rules (ASA/CAP) require it to be clear.
- **Commission and codes.** Only show codes that brands give you through their programme. Many brands pay nothing, or much less, on orders that use other codes.
- **Tax.** Register as self-employed with HMRC once money comes in, and keep records of your payments.
