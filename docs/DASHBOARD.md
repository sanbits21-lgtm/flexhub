# The branch dashboard

One screen for the branch manager (their own branch) and the owner (the whole gym, or one branch; "Business analytics" keeps the revenue and plan charts on a second tab). Website and mobile app show the same numbers, from one call: `GET /api/dashboard/overview` (`?date=YYYY-MM-DD` for another day, `?branchId=` for the owner).

## What each card means

| Card | Definition |
|---|---|
| **Today's check-ins** | Check-ins since midnight (branch time zone), against the same part of yesterday. A past day: the whole day against the day before. The small line is the last 7 days. |
| **Currently inside** | Checked in within the last 3 hours and not checked out. Only for today. It is only as good as the check-outs recorded. |
| **New registrations** | Members who joined in the last 7 days, against the 7 days before. |
| **Pending payments** | Payments still pending: total, count, and how many are **overdue** (pending for 3 days or more; payments have no due date, so age is the measure). |
| **Expiring memberships** | Active members whose plan ends in the next 7 days. |
| **Attendance trend** | Today by hour, the last 7 days, or the last 30 days. |
| **Class schedule** | The day's classes with time, room, trainer and how full: In progress / Upcoming / Finished / Cancelled. |
| **Live attendance** | The latest 8 check-ins of the day, with a badge: Member, Expiring (plan ends within 7 days), Expired, Frozen. |
| **Membership alerts** | Plans that ended this month; renewals due in 7 days; pending payments overdue; equipment services due. |
| **Branch performance** | *Engagement*: active members who came at least once in the last 30 days, as a share of all active members, with the change from the 30 days before. A branch manager sees only their own branch. |
| **Trainer availability** | *In session* while a personal-training session or a class of theirs is on; otherwise *Available*; plus when they are free again or next busy. For another day: how many sessions they have. |

Days are cut at midnight in the branch's own time zone (default India time).

## What the screen leaves out, and why
- **Add Lead**: there is no leads module (enquiries and follow-ups) in the product. The sixth shortcut is *WhatsApp reminders* or *Announcement* instead. A leads list is a feature of its own.
- **Class pictures**: a class has no image; the card shows an icon. (Room names now exist: set when a class session is created or edited.)
- **"Book Class" shortcut**: the website has no classes page (classes are managed in the app), so there is no website shortcut for it.
- **Alerts bell**: the existing bell in the top bar is unchanged.
- **Switched-off modules**: a gym that has classes, attendance or equipment switched off sees a plain "switched off" note in that card, never an error.

## Where the code is
`backend/controllers/dashboardOverviewController.js` (numbers) · `frontend/src/pages/dashboard/BranchOverview.jsx` · `mobile/src/screens/ManagerHome.tsx` · tests in `backend/tests/dashboardOverview.test.js` (24).

## Revenue overview (Business analytics tab; also the mobile app's analytics)
Money collected, day by day. **Month** is shown first; **Week** (Monday to Sunday) and **Day** can be chosen, for any date. A period
still running is compared with the same stretch of the one before. "Collected" means payments marked paid, by the day they were
paid, cut at midnight in the branch's time zone (India time for all branches together). `GET /api/dashboard/revenue?view=day|week|month&date=YYYY-MM-DD&branchId=`
(owner and branch manager; a manager sees their own branch).

