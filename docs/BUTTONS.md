# Who clicks what

Every action in the panel, by role. All of these were clicked through in a real browser against the real API.

Roles: **Owner** (platform), **Organiser** (runs events), **Gate staff** (scans), **Customer** (no login).

## Customer (no login) — the public site at `/`

| Where              | Button                                       | What happens                                                                                                             |
| ------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Home `/`           | Spotlight **Book tickets** / dots            | The featured shows rotate every 7 s (paused on hover); the button opens the show                                         |
| Home / header      | Category links, **All shows**, search        | Open `/explore/<category>`; search matches title, venue, city, organiser, language                                       |
| `/explore`         | Category / date / **Free** / city chips      | Filter the catalogue (URL keeps the filters, so it can be shared)                                                        |
| Show page `/e/:id` | **Book tickets**                             | Opens **Confirm your show** (date, time, venue)                                                                          |
| Confirm your show  | **Continue** (seat map) / **Choose tickets** | Seat map: asks **How many seats?** (1–10), then opens the seat map. Open seating: opens the ticket types                 |
| Seat map           | A free seat                                  | Picks it and the free seats to its right in the same row and type, up to the number wanted. Tap a picked seat to drop it |
| Seat map           | Ticket type chips                            | Highlight that type's seats                                                                                              |
| Seat map           | `+` / `−`                                    | Zoom (on phones the map pans sideways)                                                                                   |
| Summary            | **Change** (seats)                           | Change how many seats                                                                                                    |
| Ticket types       | `+` / `−` per type                           | Choose counts (limited by what is left and 10 per booking)                                                               |
| Summary            | **Proceed**                                  | Goes to **Your details** (name, WhatsApp number)                                                                         |
| Your details       | **Continue to payment**                      | Holds the seats for 15 min. If someone took a seat a moment earlier, you go back to the map with a message               |
| Payment            | **Pay ₹…**                                   | Razorpay (test mode: a stand-in with **Pay** / **Simulate failure**). A failure shows the bank's reason                  |
| Payment            | **Change seats**                             | Releases the hold (after checking no money arrived) and returns to the map                                               |
| After paying       | Booking page `/b/:id`                        | _Confirming your payment_ until Razorpay confirms, then one ticket stub per person with its QR                           |
| Ticket stub        | **Save QR**                                  | Downloads the QR as a PNG                                                                                                |
| Header             | **For organisers**                           | Sign-in page; the panel lives at `/admin`                                                                                |

## Owner

| Where      | Button                                                         | What happens                                                                                                      |
| ---------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Sidebar    | Dashboard, Organisers, Events, Gate scan, Gate staff, WhatsApp | Opens that page                                                                                                   |
| Sidebar    | Theme / Sign out                                               | Light-dark switch / ends the session                                                                              |
| Organisers | **Appoint organiser**                                          | Creates an organiser and their login (name, phone, commission %, email, password)                                 |
| Organisers | **Commission**                                                 | Changes the % for future events (existing events keep their rate)                                                 |
| Organisers | **Disable / Enable**                                           | Blocks or restores that organiser's login                                                                         |
| Events     | (no New event button)                                          | Owners view events; organisers create them                                                                        |
| WhatsApp   | **Connect WhatsApp** / **Send test** / **Disconnect**          | Links the platform number by QR (needs `WHATSAPP_PROVIDER=qr`). Used when an organiser has no number of their own |
| WhatsApp   | Open in WhatsApp / Resend                                      | See Organiser                                                                                                     |

## Organiser

| Where      | Button                                                        | What happens                                                                               |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Events     | **New event**                                                 | Creates a **draft** (title, venue, start, price, capacity). Not visible to customers       |
| Event page | **Edit**                                                      | Changes details. Capacity cannot go below seats already taken                              |
| Event page | **Publish**                                                   | Makes the booking link live                                                                |
| Event page | **Unpublish**                                                 | Back to draft. Only available while no ticket is sold                                      |
| Event page | **Cancel event** then **Cancel event** (confirm) / Keep event | Cancels all bookings and voids all tickets. Cannot be undone                               |
| Event page | **Copy** / **Open page**                                      | Copies the booking link / opens the customer page                                          |
| Gate staff | **Add staff**                                                 | Creates a scanner login for your events                                                    |
| Gate staff | **Disable / Enable**                                          | Blocks or restores that scanner's login                                                    |
| WhatsApp   | **Connect WhatsApp**                                          | Shows a QR. On the phone: WhatsApp, Linked devices, Link a device, scan. Becomes Connected |
| WhatsApp   | **Send test**                                                 | Sends a test message to the 10-digit number you typed (only when Connected)                |
| WhatsApp   | **Disconnect / Cancel**                                       | Unlinks the number (or cancels the QR); sending falls back to the platform number          |
| WhatsApp   | **Open in WhatsApp**                                          | Opens WhatsApp with the confirmation pre-filled; press Send (free, manual)                 |
| WhatsApp   | **Resend**                                                    | Puts the message back in the queue                                                         |

## Gate staff

| Where     | Button                              | What happens                                             |
| --------- | ----------------------------------- | -------------------------------------------------------- |
| Gate scan | Event dropdown                      | Chooses which live event you are scanning for            |
| Gate scan | **Entry / Exit**                    | Mode for the next scan                                   |
| Gate scan | **Check in / Check out** (or Enter) | Checks the typed or pasted ticket code or QR link        |
| Gate scan | **Scan with camera**                | Uses the phone camera (only on browsers that support it) |

Scan results: Entry allowed · Exit recorded · Already inside (scan at exit first) · Never entered (scan at entry first) · Already exited (scan at entry to re-enter) · Ticket not found · Ticket is for a different event · Ticket is cancelled · Event is not open for entry. Re-entry is allowed: exit, then entry again.
