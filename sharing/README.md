# Share an Atlas project

Choose **Share** on the current project. In your default browser, select **Continue with Google** and pick an account. Existing sessions open the invitation form directly. A signed-in owner reaches the invitation form automatically. Local network permission is no longer needed.

Atlas starts the connection from the app. The browser authorizes a single project for the current session using a ticket that expires after 15 minutes. Atlas keeps the project on this computer until the owner signs in. Reopening the same project preserves changes already made online. The desktop gets a session limited to that project, and its window can open the online board. Signing out revokes that access.

Enter the recipient’s email, choose their role and select **Copy link**. Send them the full link. They sign in once using that address. To open the shared project in the desktop app, choose **Shared with me** from the project switcher and select the project in the browser. The app opens the shared board with their assigned role. This also works when the browser blocks access to the local network. They can keep working in the browser on a phone or computer.

A project address looks like `/p/<uuid>`. Members can bookmark it. The private part of a one-time invitation starts with `#access=`. Atlas removes it from the address bar and checks membership on every project request. Only the verified recipient can redeem an active invitation.

After you choose Share, the app waits for a signed-in owner before sending the initial project. The browser never needs to search your local network to publish. The private board opens with the recipient field focused. Enter the email, choose the permission and copy the link.

## Privacy and sync

The first transfer creates a private online copy from the task fields listed in `ui/ShareProject.jsx`. It includes the text of task descriptions, assignments, next steps, blockers and dependencies. Review this text for private information. Journal entries, local sessions, private custom fields and attachments stay on the computer. The temporary desktop transfer stays in memory, is single-use and expires after 15 minutes. Opening Share again from the same desktop profile reopens the existing online board. The copies are independent. Edit the online board to work together and keep phones and agents current. Use **Open online** to return to the shared board. The desktop server holds a session for that project in memory. Signing out in the browser ends the paired session too.

The board checks revisions and refreshes while visible, slowing down when idle. A new arrival signals the owner or admin of an open project. Sound needs browser audio permission and a prior interaction. Browser activity, the device label and the last observed network address can help an admin recognize a session. A name or IP alone cannot establish a physical device's identity. My devices lists the current account's active browsers and supports signing them out.

## Access and invitations

- **Allowed emails** are specific to a project. A workspace login never creates project access by itself. Only the owner or a verified admin can issue a viewer, editor or admin invitation. The pending email and link expire together after the selected time. Issuing a second invitation to the same email invalidates the old one. Cancel a pending invitation under **Invitations**. Remove an active email under **People** to stop project access on every device. Previously displayed data cannot be recalled.
- **Sign-in** uses the Google account picker. Google verifies the user and Atlas validates the signed identity for its own client and this browser. Atlas checks membership or the email on the one-use invitation separately. The account picker requests no access to Google Drive or Gmail messages. **Use another email** is available for accounts that need email verification and a passkey.
- **View only** can read. **Editor** can change tasks and the project brief. **Admin** can also view devices and pending links, issue invitations, revoke members and manage agent keys. Admins must be verified. The owner is protected. Sensitive changes request recent passkey verification.
- **Agents** receive an expiring key for one project. In Share → Agents, create one key per agent. Store the displayed ATLAS_AGENT_KEY, ATLAS_PROJECT_ID and ATLAS_TEAM_URL in the agent's secret settings. Use the guest service origin without a path. Run `python -B sharing/atlas_agent.py` with these variables in the environment. Never put a key in a project, a log or a repository. Revoke it under Agents when work ends.

## Deployment and tests

Set `ATLAS_MODE=public` and `ATLAS_ORIGIN` to the shared service’s exact HTTPS origin. Set `ATLAS_GOOGLE_CLIENT_ID` to the public Web application ID registered for that origin in Google Auth Platform. Use an External audience to support personal Google accounts. The Google Identity Services popup uses a JavaScript callback, with no server redirect or client secret. If you use the alternative email flow, configure email-link sign-in in Identity Platform with the action handler at `/login` and provide `ATLAS_WEB_KEY` via Secret Manager. Project membership and action permissions are checked in Atlas.

Use a separate origin for the agent service. Set `GOOGLE_ORIGIN` to the browser origin and `QUICK_ORIGIN` to the agent origin on both services. Keep the desktop server’s `ONLINE` origin aligned with the browser service. Both services use the same Firestore database. Passkeys are bound to the browser hostname.

From the repository root, install the packages in `sharing/requirements.txt` in an isolated environment and install the UI build dependencies with `npm ci` and `npm install --no-save --package-lock=false playwright-core` inside `ui`. Run `python -B sharing/test_google.py`, `python -B sharing/test_public.py`, and `python -B sharing/check_access.py` with Chrome available. These tests exercise only loopback fixtures, including a virtual passkey, one-use invites, project isolation, conflict handling, role checks and revocation. Verify mailbox delivery, a hardware passkey and target devices separately after deployment.
