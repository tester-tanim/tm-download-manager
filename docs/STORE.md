# Publishing the browser extension

Checked against the stores' documentation in December 2026. Read the current pages before
submitting: they change.

## Build

```sh
cd extension
npm ci
npm test
npm run build
```

| File in `extension/build/` | Use |
|---|---|
| `tmdm-chromium-store.zip` | Chrome Web Store and Edge Add-ons (no `key` in the manifest) |
| `tmdm-chromium.zip`, `chromium/` | Unpacked loading; keeps the development ID |
| `tmdm-firefox.zip` | Firefox Add-ons |

The extension version (`extension/package.json`) must equal the app version.

## Text every store asks for

- **Single purpose:** hands browser downloads to TM Download Manager, a download manager installed
  on the same computer.
- **Data:** page and file addresses, referrers, the cookies a download needs and, if the user turns
  it on, a form's contents are passed to that app on this computer. Nothing is sent to a server of
  ours. There are no ads, accounts or analytics.
- **Privacy policy:** write one saying the above and host it at a public URL (for example in the
  GitHub repository). The stores ask for the URL.
- **Permission justifications:**

| Permission | Why |
|---|---|
| `downloads` | See a starting download and cancel it once the app has taken it |
| `nativeMessaging` | Talk to the app |
| `cookies` | Send the download's own site's cookies, so logged-in downloads work |
| `webRequest` (Firefox also `webRequestBlocking`) | Read the request's referrer and form data, and detect video streams |
| `webNavigation` | Forget a tab's detected videos when it moves to another page |
| `contextMenus` | "Download with TM Download Manager" |
| `scripting` | Collect the links, images or videos of the current page when asked |
| `storage`, `alarms` | Keep settings; check the app is there |
| `<all_urls>` | A download or video can come from any site |

- **Remote code:** none.

## Chrome Web Store

1. Register at the Chrome Web Store developer dashboard (one-time fee; the account's email can't be
   changed later).
2. **Add new item**, upload `tmdm-chromium-store.zip`. Don't submit yet.
3. **Package** tab > **View public key**. Put the key, on one line, in `chromeKey` in
   `extension/identity.json`, and the item ID in `chromeId` there and in `CHROME_EXTENSION_ID`
   (`crates/native-host/src/lib.rs`). Development builds then have the store's ID.
4. Rebuild the app and extension, and check that a download is still taken over.
5. Fill in Store listing, Privacy and Distribution, then **Submit for review**.

## Edge Add-ons

1. Enrol in the Microsoft Edge program in Partner Center (no fee).
2. **Create new extension**, upload `tmdm-chromium-store.zip`.
3. Fill in Availability, Properties, Privacy and a Store listing (description of at least 250
   characters and a logo).
4. After the upload, look up the extension ID Edge gave it. If it differs from `chromeId`, add it
   to `STORE_EXTENSION_IDS` in `crates/native-host/src/lib.rs` and release the app **before** the
   extension goes live. Without that the app refuses the store's extension.
5. **Publish**. Certification can take several working days.

## Firefox Add-ons

The ID is fixed by the manifest (`extension/identity.json`), so nothing in the app changes.

1. Sign in at addons.mozilla.org and submit `tmdm-firefox.zip`. Choose **On this site** to list it,
   or **On your own** to get a signed file to distribute yourself. Release Firefox installs only
   signed add-ons.
2. The build is minified, so attach the sources:

   ```sh
   git archive --format=zip -o tmdm-extension-source.zip HEAD extension
   ```

   Build notes for the reviewer: Node 24, `npm ci`, `npm run build`, output in `build/firefox`.
3. The manifest declares the data passed to the app (`browsingActivity`, `websiteActivity`,
   `websiteContent`, `authenticationInfo`), because Mozilla's consent rules apply to native
   applications too. Firefox shows this at install. Check Mozilla's Add-on Policies, section 6,
   and describe the same in the listing.
