# The iPhone app

The app shows your plans, adds new ones, and has widgets. It talks only to your own Mac, through Tailscale, so the Mac has to be on for new plans to arrive. Changes you make while it's off wait on the phone.

This part takes longer than the rest. Claude Code or Codex can help: “Set up the iPhone app using docs/iPhone.md.”

You need Xcode (free in the App Store), an iPhone with iOS 26 or later, and a free [Tailscale](https://tailscale.com) account with Tailscale signed in on both the Mac and the iPhone.

1. **Say whose phone it is.** Put the email you use for Tailscale in `~/Library/Application Support/Planner/phone.json`. Without this file the app's door stays shut.

   ```json
   { "owner": "you@example.com" }
   ```

2. **Restart Planner,** then let Tailscale pass the app's requests to it:

   ```bash
   tailscale serve --bg --https=8443 http://127.0.0.1:8017
   ```

   Use `serve`, which only your own devices can reach. Never use `tailscale funnel`, which opens it to the whole internet.

3. **Give the app your own names.** Make the file `iPhone/Local.xcconfig`. Your team ID is in Xcode's settings, under Accounts. The Mac's name is in the Tailscale app.

   ```
   PLANNER_ID = com.yourname.planner
   DEVELOPMENT_TEAM = YOURTEAMID
   PLANNER_MAC = your-mac.your-tailnet.ts.net
   ```

4. **Put it on the phone.** Plug in the iPhone, open `iPhone/Planner.xcodeproj` in Xcode, pick your iPhone at the top, and press ▶. The first time, the iPhone asks you to turn on Developer Mode and to trust your account, under Settings, General, VPN & Device Management.

With a free Apple account the app stops opening after 7 days. Press ▶ again to renew it. Your plans aren't affected.
