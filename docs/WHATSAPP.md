# WhatsApp reminders

Two ways to remind members that a plan is ending or has ended. Both can be used together.

## 1. One tap each (free, switch: *WhatsApp renewal reminders*, `features:whatsappReminders`)

A list of everyone whose plan ends within 3 to 30 days, or has ended, with a button that opens WhatsApp with the message already written.
A person taps send in WhatsApp. WhatsApp does not allow a link to message several people at once, so this is as fast as the free route gets.

- Website: **Members > WhatsApp reminders**. Also a **Remind on WhatsApp** link on each row whose plan is ending.
- Mobile app (owner and branch manager): **Home > Remind members on WhatsApp**.
- Left out: deactivated members, members with no usable number, and members marked **Do not message on WhatsApp** (edit member).
- Nothing is sent by FitzyClub.

## 2. Automatic, to everyone at once (the gym's own WhatsApp Business account; switch: *WhatsApp bulk messages*, `features:whatsappBulk`, off by default)

The gym buys and owns its WhatsApp Business (Cloud API) number, connects it itself, and Meta bills the gym directly for each message.
FitzyClub stores the gym's access token **encrypted** and sends the gym's approved template to each member.

Platform admin: switch **WhatsApp bulk messages** on for the gym in Workspace. The gym then sees **WhatsApp** in its menu.

### What the gym does (WhatsApp page, owner)
1. **Connect:** Phone number ID, WhatsApp Business Account ID and a permanent access token from Meta's WhatsApp setup. The details are checked with WhatsApp before they are saved. The token is never shown again.
2. **Templates:** create two *Utility* templates in WhatsApp Manager and wait for approval, then pick them (the page lists the approved ones). The page shows the suggested text. Placeholders, in order: `{{1}}` first name, `{{2}}` gym name, `{{3}}` end date, `{{4}}` days left.
3. **Consent:** confirm that the members agreed to be messaged. Nothing is sent until this is ticked.
4. **Test:** send a test message to your own number.
5. **Send:** choose *ending soon* or *already ended*, the window, and the branch. *See who will get it* shows the number and who is left out, then *Send*.
6. **Delivery updates (needs the app secret):** paste the callback URL and verify token into the Meta app's webhook settings. The log then shows delivered and read, and a member who replies **STOP** is never messaged again. Paste the app secret too: every callback is checked against Meta's signature, and callbacks from a gym that has not saved it are refused (`WHATSAPP_ALLOW_UNSIGNED=on` lifts that, not recommended).

A branch manager can send for their own branch and read the log, but cannot connect the account or see the setup token.

### Campaigns (the gym builds its own)

Beyond the two renewal reminders, a gym creates **campaigns**: birthday wishes, a welcome message, payment reminders, win-back, offers. For each:

| You choose | Options |
|---|---|
| **Who gets it** | Birthday today; new members (joined in the last N days); a payment pending; members who have not visited for N days (needs attendance); plan ending soon; plan already ended; every member in good standing. Optionally one branch. |
| **Template** | One of the gym's approved templates (the page lists them). The category and number of blanks come from WhatsApp, not from the browser. |
| **What fills each blank** | First name, full name, gym, branch, plan, end date, days left, amount due, member code, or your own fixed text. |
| **Do not repeat within** | N days per member. Defaults: 3 days; birthdays 300 days; welcome 365 days. |
| **Automatic** | Optional: send every day at an hour you choose (India time). |

The owner builds, edits, tests and deletes campaigns (up to 30). A branch manager can run them for their own branch.

### Consent: two kinds of message
- **Service messages** (renewal reminders, payment due, welcome): the gym's one confirmation that members agreed to be messaged is enough.
- **Promotional messages** (offers, birthday wishes, win-back): each member must have agreed **themselves**. They tick "Send me offers and birthday wishes on WhatsApp" in their app (Profile), or staff record it when editing the member. A template WhatsApp itself calls MARKETING is always treated as promotional, whatever the gym calls it.
- A member who replies **STOP** loses both. A member who turns offers back on in their app lifts an earlier stop.

### Daily automatic sending (optional, per reminder and per campaign)
Turn on "send automatically every day at ...". About every 10 minutes the server sends what is due: the chosen hour has started (up to 3 hours ago, to cover a restart) and it has not run today. It uses the same checks, opt-outs and limits as a person pressing Send, appears in the log as *automatic*, and records its last result. It does nothing if the platform switch is off, consent is withdrawn, the connection is removed, or a person is sending at that moment (it tries again at the next check). Set `WHATSAPP_AUTO=off` on all but one server if you run several.

### Your daily limit
The owner sets the most messages the gym will send in 24 hours (to control what it pays Meta), from 1 up to the server's ceiling (`WHATSAPP_DAILY_CAP`, default 1000). It covers reminders and campaigns together and the daily automatic sends. Test messages do not count.

### Guard rails
- Never sent: members who opted out, with no usable number, deactivated, frozen or cancelled (campaign audiences also keep their own rules, such as "plan ended").
- A campaign is never sent twice to the same member within its "do not repeat" window.
- At most 300 per send, and one send at a time per gym (a double click cannot message anyone twice).
- A send **stops early** and says why when WhatsApp reports a problem with the gym's setup: a rejected token, a template that does not match or is not approved, too many messages too fast, or a blocked account. One member who cannot be reached never stops the others.
- WhatsApp's error codes are shown in plain words. **Check connection** re-tests the token (tokens from Meta's quick-start page expire after 24 hours; use a permanent System User token).
- Names are cleaned (line breaks, tabs, long runs of spaces) so WhatsApp does not reject them. Only 10-digit numbers starting 6 to 9 are sent to.
- Every connect, disconnect, campaign change and send is in the audit log. The message log keeps only the last 4 digits of each number, for 6 months.
- A gym's data is separate: one gym can never read, run or change another gym's connection, campaigns, log or members, and a STOP for one gym never opts out another gym's member.

### Server settings
| Setting | Meaning |
|---|---|
| `SECRETS_KEY` | Long random text used to encrypt stored access tokens. If it is not set, `JWT_SECRET` is used, so changing `JWT_SECRET` would make saved tokens unreadable (gyms would reconnect). Set it in production; adding it later is safe (tokens already saved stay readable), changing it afterwards is not. Render generates it (`render.yaml`). |
| `WHATSAPP_DAILY_CAP` | The most any gym may send per 24 hours (each gym sets its own limit up to this). Default 1000. |
| `WHATSAPP_AUTO` | `off` stops this server running the daily automatic sends. |
| `WHATSAPP_GRAPH_URL` | For tests and proxies only. Default is Meta's Graph API. |

### What is not tested
Everything is tested against a stand-in for Meta's API (`backend/tests/whatsappBulk.test.js` and `whatsappCampaigns.test.js`). Nothing has been sent through a real WhatsApp
account. Before offering this to customers, connect a test number and send a template to your own phone.
