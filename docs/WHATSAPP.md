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
6. **Delivery updates (optional):** paste the callback URL and verify token into the Meta app's webhook settings. The log then shows delivered and read, and a member who replies **STOP** is never messaged again. Paste the app secret to have every callback checked against Meta's signature.

A branch manager can send for their own branch and read the log, but cannot connect the account or see the setup token.

### Guard rails
- Never sent: members who opted out, with no usable number, deactivated, frozen or cancelled.
- The same reminder is not sent to the same member again within 3 days (unless forced).
- At most 300 per send and `WHATSAPP_DAILY_CAP` (default 1000) per 24 hours per gym. Test messages do not count.
- If WhatsApp rejects the token, sending stops at once and the owner is told to reconnect.
- Every connect, disconnect and send is in the audit log. The message log keeps only the last 4 digits of each number, for 6 months.
- A gym's data is separate: one gym can never read or use another gym's connection, log or members, and a STOP for one gym never opts out another gym's member.

### Server settings
| Setting | Meaning |
|---|---|
| `SECRETS_KEY` | Long random text used to encrypt stored access tokens. If it is not set, `JWT_SECRET` is used, so changing `JWT_SECRET` would make saved tokens unreadable (gyms would reconnect). Set it in production. |
| `WHATSAPP_DAILY_CAP` | Messages per gym per 24 hours. Default 1000. |
| `WHATSAPP_GRAPH_URL` | For tests and proxies only. Default is Meta's Graph API. |

### What is not tested
Everything is tested against a stand-in for Meta's API (`backend/tests/whatsappBulk.test.js`, 36 tests). Nothing has been sent through a real WhatsApp
account. Before offering this to customers, connect a test number and send a template to your own phone.
