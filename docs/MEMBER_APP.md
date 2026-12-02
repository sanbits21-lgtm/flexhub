# Member web app (PWA)

Members can use FitzyClub from their phone's browser and install it to the home screen, instead
of (or as well as) the native app. It is a section of the same website, so there is nothing
extra to deploy.

## Where it lives
- **Address:** `https://<your-site>/member` (on a gym's own address, `https://<gym>.<your-domain>/member`).
- **Sign in:** member code or email, and the password staff create with *App login / reset* on the
  Members page. The login popup shows the address to hand to the member.
- Staff keep using the website as before. A staff session and a member session in the same
  browser never mix (separate sessions).
- Opening a page while signed out (for example a bookmarked **My pass**) sends the member to sign
  in, then straight back to that page.

## The front-desk QR code
Owners and branch managers open **Member App QR** in the menu. It shows a QR code for the gym's member
app address, with buttons to **Print poster** (stick it at the front desk), **Show full screen** (hold the
manager's screen up to a member) and **Copy link**. A member points their phone camera at it, taps the
link, and lands on the member sign-in page. The code holds only the public address (no member data, never
expires) and signs nobody in. It is not the same as **My pass**, the member's own rotating code that the
desk scans to check them in.

## What members get (same as the native app)
Home (membership days left, visits, next session) · Sessions (personal training, classes, cancel) ·
Workout and Diet (plan from the trainer, or make your own) · My gym (trainers, equipment) ·
Profile (photo, details, goals, password, theme, delete account) · My pass (rotating QR for the
front desk; needs *QR check-in* on) · Payments (receipts; needs *Payment history in the member app* on).

## Busy times (switch: *Busy times in the member app*, off by default)
Home > **Busy times**. For the member's branch: how busy it is now, how busy each hour usually is on each day (from the last four
weeks of check-ins), and quieter times later today. Needs *Attendance* on, and at least 30 check-ins in the four weeks.

- Members see **levels** (quiet, moderate, busy), never a head count.
- **Men and women:** off until the gym **owner** ticks *Show members the share of men and women* on the Attendance page. Even then
  it appears only while at least 10 people are inside, including at least 3 women and 3 men, with the gender recorded for most of
  them, and is rounded to the nearest 10%. In a quiet gym a count would point to one person.
- "Inside now" means checked in within the last 3 hours and not checked out.

## Writing and sharing plans (switch: *Members write and share plans*, off by default)
On **Workout** and **Diet** a member can write their own plans (up to 30), and **Share** one: it gets an 8 character code. Another
member of the **same gym** types the code to see the plan and save their own copy. Nobody can browse other members.

- A code shows the plan as it was when shared (share again to update it), works for 90 days, and stops when the owner of the plan
  taps *Stop sharing*, deletes the plan, or deletes their account.
- Only plans the member wrote or saved can be shared. Generated plans can mention the member's health, and trainer plans were
  written for one person.
- The recipient sees the sharer's first name and a note that the plan was written by a member, not the gym.

## Renewing from the app (switches: *Renew from the member app*, off by default, and *UPI payment collection*)
Home > **Renew membership**: choose a plan, pay the gym's UPI ID (button or QR), enter the 12-digit transaction number. **Nothing
changes until staff confirm** on **Renewal payments** (website menu, or *More* in the mobile app), after checking the money arrived.
Confirming extends the membership and records a UPI payment with the transaction number; rejecting shows the member the reason.

- The new period starts when the current one ends, even if the member picks a different plan, so paid days are never lost. (At the
  front desk, changing the plan still starts today, so a wrong plan can be corrected.)
- One waiting request per member; a transaction number can be used once per gym. The price is set by the server.
- The gym needs a UPI ID saved (Payment settings), or the screen says to renew at the desk.

## Trainers: one plan to many, body type, videos
- **Send a plan** (trainer: *My Members*; owner and manager: *Members*; also in the mobile app): write once, narrow the list by
  body type, goal, level and food preference, tick up to 200 members. Each gets their own copy. A trainer reaches only the members
  assigned to them.
- **Body type** (lean, athletic, heavier build) is set by staff in the plan window or the send list. Members never see it.
- Each exercise can carry a **YouTube** link. Other sites are refused. The web app plays it in place (loaded only when tapped); the
  mobile app opens YouTube. Generated plans never include links.

## Progress and badges
**Progress** (from Home > *Progress & badges*) is private to the member. They log weight and, if they
know it, body fat, with a date and a note; the screen draws their weight over time and shows the change
since they started (BMI appears as a number only, never labelled). Measurements a trainer or manager
takes with them appear too and cannot be deleted by the member; the member can delete their own.

**Badges** are worked out from data the app already holds, each time it is opened, so nothing is stored:
visits (1, 10, 25, 50, 100, 250), weeks in a row with a visit (4, 12, 26), months as a member (3, 6, 12),
tracking (first measurement, a month of measurements), and body changes. Weight badges follow the
member's own goal: *lose fat* earns "down 2, 5, 10 kg", *build muscle* earns "up 2, 5 kg", other goals
earn none. Body-fat badges (down 2, 5 points) appear once a body-fat reading exists. Badges not yet
earned show how far off they are.

## Ratings (per-gym feature)
Off by default. A platform admin switches **Ratings of the gym and its trainers** on for a gym in its
feature list. Then, on **My gym**:
- A member rates the **gym** (1 to 5 stars, optional comment) after their first visit.
- A member rates a **trainer** who is assigned to them or has trained them.
- One rating per target; rating again replaces it, and it can be withdrawn.
- Members see the gym's **average only once 5 members have rated**, so a score never exposes one
  person. A trainer's score is **never shown to members**.
- Owners and branch managers see all scores and comments on **Ratings** in the menu. Comments are
  **anonymous**: the member's identity is stored only to stop double votes and is never returned.
- Trainers do not see ratings. Nothing here is shown to other members, and there is no feed yet.

The native (Expo) app has the same screens: **Progress & badges** on Home, the rating cards on **My gym**,
and, for owners and branch managers, **Ratings** under *More* (shown only when the feature is on).

## Installing
- **Android / Chrome:** open the address, then menu → *Install app* (or the install banner).
- **iPhone / Safari:** *Share* → *Add to Home Screen*.
The installed app is named after the gym and tinted with its brand colour
(`/member.webmanifest` is generated per gym address).

## Staying signed in
- A member stays signed in until they have **not opened the app for 30 days** (or 180 days in
  total), even though each request's short-lived key lasts only 15 minutes. The app renews it
  quietly in the background; the member never sees this.
- **Sign out** is on the Profile screen, and so is **Sign out of all devices**.
- Changing the password signs the member out on every *other* phone and browser, not the one they
  are using. Staff re-issuing the app login, or the member deleting their account, signs them out everywhere.
- **Five wrong passwords lock that member code for 15 minutes** (longer if it keeps happening). The
  right password is refused while locked. Staff can still re-issue the login.
- New passwords must not be common or guessable (for example `Password123!`) and must not contain
  the member's own name, email or phone number.
- Technical detail: the long-lived part is a cookie the page cannot read; see [SECURITY.md](./SECURITY.md).

## Offline
The app shell is cached, and each screen keeps its last good copy on the phone, so a workout plan
or schedule opens without signal (with an "offline" note). With no signal the member **stays
signed in**: the app only signs them out if the server explicitly refuses, never because the
connection dropped. The first request after signal returns renews the session by itself.
Anything that must be current (the entry pass, saving changes) needs a connection.

## Not in the web app
Push notifications and the staff screens of the native app (those use the website). The native
app remains available and uses the same accounts and data.

## Notes for the gym
- Staff create the login; members cannot sign themselves up. A member who forgot their password uses **Forgot your password?** on the sign-in page (member code or email): if the gym has an email address for them, a single-use link (valid an hour) lets them choose a new one. A member with no email on file asks the front desk, who use *App login / reset*.
- Deleting an account in the app erases the member's personal data; the gym keeps its payment and
  attendance records.
- A gym that is **suspended** locks its members out. A gym whose **plan or trial has ended** does
  not: members are never penalised for the gym's billing.

## Check-in by phone location (opt-in)

Off for every gym until a platform admin switches on **Check in by phone location** (`features:geoCheckIn`) in Workspace. QR check-in is separate and unchanged.

**Set up (owner):** Branches > Edit > *Gym location* > stand at the entrance and tap **Use my current location**. The check-in distance defaults to 100 m (50 to 300). Phone geofencing is not dependable below about 100 m, and GPS indoors drifts by tens of metres, so a smaller circle misses real members.

**Member:** Pass screen > *Check in with your phone* > **Turn on**. The member's choice and its time are stored; turning it off removes the consent time.
- Web app (PWA): tap **I'm at the gym** (a browser only reads the position while the app is open).
- Mobile app: also checked in automatically, **after staying 15 minutes** inside the circle (so walking or driving past does not count), and out on leaving, if location is set to *Always* (Android: *Allow all the time*). Needs a development or store build, not Expo Go. Android does not restart a force-closed app for geofence events; iOS does.

**The 15 minute stay (automatic only; the button is instant):** on arrival the phone calls `/geo/arrive`; the server keeps only the arrival *time* (`geoCheckIn.arrivedAt`) and records nothing. The visit is then counted, dated from the arrival, by whichever happens first: the phone confirms (`/geo/confirm`) at 15 minutes with a fresh in-circle position, the member opens the app after 15 minutes, or the phone reports leaving after at least 15 minutes (`/geo/check-out`). Leaving sooner drops the arrival and records nothing. An arrival not finished within 6 hours is forgotten. A phone that is switched off or force-closed for the whole stay and never reports leaving records nothing.

**How it is judged:** the phone sends its position to `POST /api/member-app/geo/check-in`. The **server** measures the distance to the branch and refuses a reading whose accuracy is worse than 100 m. The position is never stored or logged; the attendance record has method `geo` and no coordinates. The normal rules still apply (deactivated, expired, frozen members cannot check in). Check-out (`/geo/check-out`) needs no position.

**Store review:** background location needs a declaration on Google Play and a justification for Apple; the in-app text says the position is used only to check the member in and is not saved.

**Known limits:** a position can be faked with a mock-location app (the server checks distance and accuracy, not the device). There is no waiting period, so someone walking past inside the circle is checked in; QR scanning remains the stricter option.
