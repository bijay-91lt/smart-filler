# Smart Filler

Chrome extension that fills forms with type-aware fake data and fixes the values that the page rejects.

## Install

1. Download `smart-filler-1.4.6.zip` from this repository and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.
4. Open a page with a form and press `Alt+Shift+F`, or click the extension icon.

To update, replace the files in that folder with the new version and click the reload icon on the extension card.

## Options

Right-click the extension icon and choose **Options**.

- **Country**: Nepal, United States, India or United Kingdom. Names, addresses and currency follow it, and country, state, city and currency dropdowns pick the matching option when the list has one.
- **Keep using the same person**: reuse one name, email and password until the tab closes or the country changes. Useful for forms with several steps.
- **Telecom values**: realistic values for telecom fields such as DID, extension and SIP port.
- **Always fill the whole page**: otherwise only the form that has the cursor is filled. While a modal dialog is open, only the dialog is filled.
- **Checkboxes and switches**: turn on some at random (the default), all, only required ones, or leave them as they are. Required ones are always turned on in random mode.

## Report

After each fill, a report shows what was filled and which errors remain. Click an error to go to its field. **Undo** restores text fields, native dropdowns, checkboxes, switches and files. Custom dropdowns, date pickers and radio buttons keep their new values.

## Dates

Empty fields that show a date format, such as `YYYY-MM-DD` or `dd/mm/yy - dd/mm/yy`, are filled. If the field opens a calendar, Smart Filler picks one day or a start and end day, then clicks the confirm button. A picker it cannot complete is closed and listed in the report. A text date field that shows today's date is treated as a default and gets a new date. Any other date is kept.

## Phone numbers

When a country code sits beside a phone field, Smart Filler fills a number that is valid for that country. A number that does not suit the selected country is replaced, including one that was already in the field. A field that starts with a dial code, such as `+977`, gets the full international number. Without a country code, the number follows the country set in the extension options.

Validation uses [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) 1.13.14 (MIT), bundled in `vendor/`.

## Development

Load this folder itself with **Load unpacked** to work on the source.

Run the browser tests (Google Chrome is required):

```sh
cd test
npm install
npm test
```

To release, raise `version` in `manifest.json`, run `./pack.sh`, remove the previous ZIP and update the file name in the install steps.

GitHub Actions runs the tests on every push to `main` and on pull requests. Pushing a tag that matches the version, such as `v1.4.6`, also publishes a GitHub release with the ZIP attached.
