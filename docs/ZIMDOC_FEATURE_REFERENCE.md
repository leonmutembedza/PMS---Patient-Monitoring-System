# ZimDoc EMR feature reference for PMS

Reviewed 20 December 2026. The [signed-in dashboard](https://zimdocemr.com/dashboard) initially displayed an expired-plan notice. A later visit exposed the organization menu and reminder preferences. Requested appointments still showed a trial offer. This inventory is partial. No ZimDoc records, subscriptions, purchases or messages were changed.

## Live organization controls

The [reminder panel](https://zimdocemr.com/dashboard/appointment-reminder-settings) shows 24-hour, two-hour, one-week and custom intervals. Email and SMS have separate templates with patient, date, time, provider, clinic, address and action link variables. WhatsApp and push controls appeared disabled. Preferences cover audience, patient actions that stop reminders and a final time cutoff. Delivery and saving were not exercised on ZimDoc.

The signed-in sidebar has a dark charcoal background, a red active section, a profile tile, independently expanding groups and indented links. Appointments includes requests, list, schedule, calendar, events and settings. Patients includes Out Patients, In Patients, Home Patients, wards and upcoming birthdays. Medical Record includes prescriptions and templates. I could inspect the navigation while several destinations remained subscription gated.

The sidebar exposed appointments, patients, medical records, tasks, chats, departments, staff, providers, consultations, drugs/procedures, reminders, statistics, profile and password management. Appointment routes included requests, a list, availability, calendar and events. Route visibility alone does not establish access to a working form.

## Local PMS implementation and verification

PMS combines the public dashboard layout with the existing role-specific workflows. It uses local SQLite snapshots for tasks, training and reminder preferences. SOAP content follows the existing draft and signature flow. The calendar uses local appointments. Pending visits are scheduled entries awaiting confirmation, without a public booking portal.

The PMS sidebar uses the visible ZimDoc grouping where workflows exist. Out Patients lists open consultations and In Patients lists active admissions. Both require encounter access. The primary calendar shows local time, patient names on larger screens, status colors and daily counts. Narrow layouts show times, with full details in the agenda. Booking and rescheduling use patient and provider availability from the selected department. These layouts are adaptations of the observed navigation and public information. Exact animation timing and gated calendar screens could not be verified.

The automated browser smoke test uses synthetic IPC for 18 management destinations plus Settings. It covers navigation, compact mode, calendar, patient search, chart timeline, department controls, connectivity profiles, theme switching and returning to workspace selection. Additional interactive checks used simulated IPC for course enrollment, task transitions, reminder previews, SOAP drafting and dashboard drill-downs. Rust tests exercise the storage and authorization rules separately. Native packaged desktop behavior and live service integrations remain unverified.

No hosted chat, marketplace, video consultations, accredited course delivery, external reminder dispatch or cross-clinic synchronization is implied by these screens.

## How to read the evidence

- **Observed** means a public screen or control was visible. Transactions and form submissions were not tested.
- **Preview** means a label appeared in the [homepage dashboard illustration](https://zimdocemr.com/). Its layout may differ from the live product.
- **Documented** means the [support FAQ](https://zimdocemr.com/helpSupportPage) describes the behavior.
- **Advertised** means the [product overview](https://zimdocemr.com/) or [plan comparison](https://zimdocemr.com/pricing) lists the capability. Availability, accuracy and role permissions remain unverified.

## Dashboard and navigation

| Area | Options shown in the preview |
| --- | --- |
| Main sidebar | Dashboard, Patient, Appointments, Medical Records, Prescriptions, Settings |
| Sidebar shortcuts | Staffs, Billings, Reports |
| Global search | Patients, records and courses, with a filter icon |
| Overview cards | Patient total, today's appointments with completed and remaining counts, course enrollment, monthly revenue and trend graphics |
| Activity and actions | Recent Activity with View All, Quick Actions with View Users |

The public navigation also exposes Marketplace, Pricing, Courses, Company, Refer Friend, CRM, provider registration and login or dashboard access. The footer includes Home Exercise, Resources, privacy, terms and support. The [Company page](https://zimdocemr.com/company) describes a focus on rehabilitation practices ranging from solo providers to multi-site organizations.

## Patient journey and clinical work

| Stage | Available options and behavior | Evidence |
| --- | --- | --- |
| Account setup | [Registration](https://zimdocemr.com/find-provider/signup) begins with a patient or provider choice in a two-step process. Existing users can open [login](https://zimdocemr.com/login). | Observed |
| Find care | Home search accepts care need, location and appointment type. The [directory](https://zimdocemr.com/find-provider) accepts specialty or provider name and city. Choose all, in-person or online video. Filter by specialty and insurance carrier. Sort by earliest availability, highest rating or alphabetical name. A map accompanies results. | Observed |
| Booking | A clinic website can connect service information, booking and intake on an existing domain or a vendor-built site. Staff manage the appointment calendar. Automated SMS and email reminders precede visits. | Documented |
| Intake | Patients can complete intake and assessment forms online before or during a visit. | Documented |
| Charting | Electronic records and clinical documentation are documented. The overview advertises real-time entry, SOAP notes and reusable templates. | Documented and advertised |
| Consultation | Plans list online consultations, advice, diagnosis, premium clinical diagnosis and prescriptions. The preview gives prescriptions a separate navigation entry. | Advertised and preview |
| Rehabilitation | Exercise videos, a protocol library, suggested treatments, predictive analytics and an AI medical scribe appear in product materials. Home Exercise appears in the footer. Exercise assignment and patient adherence workflows remain unknown. | Advertised and observed |
| Follow-up | Outcome tracking and clinical reporting are described. The instruments, scoring rules and report fields remain unknown. | Documented |

The sequence above organizes capabilities by patient journey. It does not establish that booking creates a chart, that forms populate notes or that prescriptions reach a pharmacy. No clinical or AI output was evaluated.

## Clinic operations

The [support FAQ](https://zimdocemr.com/helpSupportPage) describes these functions.

- **Branches** share a patient database and dashboard. Managers can control access and review performance by branch.
- **Staff** can receive different permissions. The FAQ uses therapists accessing clinical notes and administrators managing calendars and billing as examples. The complete role matrix is unknown.
- **Finance** includes billing and invoices. Monthly revenue appears in the preview. Payment collection, refunds, insurance claims and reconciliation require verification.
- **Migration** is available with vendor assistance for existing patient contacts and records.
- **Exit and export** includes downloadable CSV files for contacts, patient records and financial history before cancellation. The FAQ says in-app access ends after cancellation. Export availability after plan expiry is unknown.

The [plan page](https://zimdocemr.com/pricing) also mentions profile pages, chambers and departments. Keep those terms separate until their relationships to sites, rooms and staff are confirmed. The CRM link opens [Zimio CRM](https://www.zimiocrm.com/), a separate site. Shared sign-in and data synchronization were not verified.

## Education and commerce

| Area | Functions | Evidence |
| --- | --- | --- |
| [Course catalog](https://zimdocemr.com/courses) | Search, reset filters and view a course. Cards show price, approval indicators, level, language, description and instructor. | Observed |
| Course publishing | Practitioners and clinics can create and sell masterclasses, research reviews, case studies and practical sessions. | Documented |
| Professional development | Accredited course completion adds CPD points to the learner profile. Downloadable certificates include title, points, completion date and issuer. The homepage also advertises CEU programs. | Documented and advertised |
| Team purchases | Clinic administrators can buy products or courses in bulk and enroll multiple staff together. | Documented |
| [Store](https://zimdocemr.com/products) | Search, reset, choose a category and browse product cards. Featured items show seller, rating, reviews, prices, Add to Cart and Buy Now. | Observed |
| Seller workflow | Dashboard → Marketplace → add listing, upload images, set price and manage inventory. | Documented |
| Other store features | Supplier verification, recommendations, discounts, installments and equipment financing are promoted. Eligibility and checkout were not checked. | Advertised |

Observed store categories cover orthopedic supports, rehabilitation equipment, diagnostic equipment, electrotherapy, home medical devices, consumables, patient care, orthotics and prosthetics, clinic furniture and mobility aids.

## Subscription, referrals and support

- [Pricing](https://zimdocemr.com/pricing) shows monthly and yearly controls, Free Trial, Premium and a custom Enterprise option. The monthly trial card displayed a nonzero amount despite its name. Verify current charges and entitlements before relying on the labels.
- [Refer Friend](https://zimdocemr.com/refer) offers copy and share controls. The page describes a subscription credit for both parties when a referred trial converts to paid membership. It also points to My Profile.
- [Help & Support](https://zimdocemr.com/helpSupportPage) shows search, live chat, documentation, video tutorials, issue reporting, FAQs and a contact form with name, email, subject and message. The documentation control did not expose a separate manual during this review.
- FAQ topics include onboarding, training, password and security-question recovery, missing OTPs, registered-name changes, logout, browser compatibility, updates, loading problems, confidentiality and cancellation.

## Next review with an active demo account

Use synthetic records. For each screen capture the role, branch, menu path, fields, required values, filters, actions, state changes and error messages. Record which details were actually tested. Keep identifiers and account data out of this file.

- [ ] Compare the live sidebar, search scope, shortcuts and dashboard metrics with the preview.
- [ ] Trace patient registration, duplicate handling, chart history, attachments and assessment forms.
- [ ] Check availability, appointment changes, cancellations, reminder controls and video visit access.
- [ ] Inspect note templates, signing, amendments, prescription review, exercise assignment and AI review controls.
- [ ] Check staff permissions, branch boundaries, departments, chambers, profile settings and audit history.
- [ ] Inspect invoice states, payment options, reports, export formats and access restrictions.
- [ ] Inspect learning progress, publishing, inventory, order management and subscription settings.

For PMS planning, keep outpatient scheduling and rehabilitation distinct from ICU bed management. Available evidence does not establish support for admissions, transfers, discharge, bedside monitoring, medication administration, laboratory interfaces, clinical alert escalation or FHIR exchange. Treat these as open questions.
