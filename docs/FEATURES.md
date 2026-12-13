# FitzyClub features by role

Built from the API routes (`backend/routes`), the role menus (`frontend/src/components/navConfig.js`) and the member app pages. A feature marked *(switch)* can be turned on or off per gym by the platform team.

## Platform team (super-admin, platform-admin)
| Area | What they can do |
|---|---|
| Platform overview | Totals across all gyms, payments waiting to be confirmed |
| Gyms (tenants) | Create a gym with its first owner, edit, suspend, approve or reject a signup, renew, extend a trial, add owners, reset an owner's password |
| Feature switches | Per-gym on/off for every *(switch)* feature |
| Packages | Create, edit and delete subscription packages |
| Payments to confirm | Review a gym's proof of payment, approve or reject |
| Platform admins | (super-admin only) add, edit, remove platform admins |
| Platform settings | (super-admin only) settings, email status, test email |
| Audit log | Record of platform actions |

## Gym owner (tenant-admin)
| Area | What they can do |
|---|---|
| Today (dashboard) | Business analytics, revenue, alerts, all-branch overview |
| Members | Add (cash/UPI, receipt, welcome card), edit, delete, renew, bulk upload (CSV/Excel) *(switch)*, duplicate-phone warning, custom member fields, assign trainer *(switch)*, body metrics and body type, workout/diet plans per member, member-app login |
| Attendance | Check in / out any branch, daily list, per-member history *(switch)* |
| Scan pass | Check in by scanning the member's QR *(switch)* |
| Payments | Member payments list, receipts, edit |
| Renewal payments | Confirm or reject member renewal requests *(switch)* |
| Trainers | Add, edit, remove, reset password, assigned members, photo |
| Trainer collections and salary | Per-trainer report *(switch)* |
| Equipment | Add, edit, service log, maintenance due *(switch)* |
| Membership plans | Create, edit, delete, restrict to branches, duration |
| Branches | Add, edit, delete, add branch managers, per-branch payment account |
| Ratings | Trainer and gym ratings *(switch)* |
| Expenses and payroll | Record, void, attach receipt, payees, payroll *(switch)* |
| Reports | Summary report *(switch)* |
| Announcements | Publish, preview audience, withdraw, reminders *(switch)* |
| WhatsApp | Connect own WhatsApp Business account, templates, send reminders in bulk, campaigns, daily limit, message log *(switch)* |
| Branding | Logo, gym colour, page colours (light and dark, presets), custom subdomain *(switch)* |
| Payment settings | UPI id, per-branch account *(switch)* |
| Billing | The gym's own subscription: orders, proof upload, cancel |
| Member app link and QR | Link and QR for members to install the app |
| Classes and PT sessions | Class types and sessions, bookings, attended/no-show; personal-training sessions *(switch)* |
| Account | Sign in, forgot/reset password, change password, sign out everywhere, lockout after repeated failures |

## Branch manager
Same as the owner for their own branch only: Today, Members, Attendance, Payments, Scan pass, Trainers, Equipment, Ratings, Member app QR, Renewal payments, Expenses, Announcements, WhatsApp. No billing, branding, plans, branches, payroll or reports.

## Trainer
| Area | What they can do |
|---|---|
| Today | Coaching dashboard |
| My members | Members assigned to them, plans for them, PT sessions, classes |
| Not allowed | Anything financial, other trainers' members |

## Member (member app at `/member`)
| Area | What they can do |
|---|---|
| Sign in | Phone and password, forgot/reset, change password, sign out everywhere |
| Home | Status, days left, today's summary |
| Sessions | Book and cancel classes and PT sessions |
| Workout and diet | Own plans, AI-generated plans *(switch)*, share plans *(switch)* |
| Gym | Equipment, trainers, rate trainers *(switch)* |
| Pass | QR pass for check-in; check in by location *(switch)* |
| Progress | Log body measurements |
| Notices | Read announcements, mark read |
| Payments | History and receipts *(switch)* |
| Busy | Peak hours *(switch)* |
| Renew | Ask to renew, choose a plan, pay by UPI *(switch)* |
| Profile | Edit details, photo, WhatsApp consent, change password, delete account |
| Installable | Works as an installed app (PWA) |

## Cross-cutting
Gym isolation (one gym can never see another's data), role permissions, feature switches, rate limits and lockouts, password rules, content-security policy, audit log, email verification on signup.
