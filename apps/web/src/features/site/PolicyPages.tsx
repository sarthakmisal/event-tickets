import type { ReactNode } from 'react';
import { BRAND } from '../../lib/brand';
import { useSite } from '../../lib/hooks';
import { SiteLayout } from './SiteLayout';

/** Short policies that describe what this app really does. Keep them in step with the code. */
function Policy({ title, children }: { title: string; children: ReactNode }) {
  const site = useSite();
  return (
    <SiteLayout bare>
      <article className="site-wrap policy">
        <h1>{title}</h1>
        {children}
        <h2>Contact</h2>
        <p>
          {site?.name ?? BRAND}
          {site?.address && (
            <>
              <br />
              {site.address}
            </>
          )}
          {site?.phone && (
            <>
              <br />
              Phone: <a href={`tel:${site.phone.replace(/[^+\d]/g, '')}`}>{site.phone}</a>
            </>
          )}
          {site?.email && (
            <>
              <br />
              Email: <a href={`mailto:${site.email}`}>{site.email}</a>
            </>
          )}
        </p>
      </article>
    </SiteLayout>
  );
}

export const TermsPage = () => (
  <Policy title="Terms">
    <h2>What we do</h2>
    <p>
      We sell tickets for events run by independent organisers. The organiser named on the event
      page runs the event and is responsible for the show itself.
    </p>
    <h2>Your ticket</h2>
    <ul>
      <li>
        One ticket admits one person. Show its QR code at the gate, on your phone or on paper.
      </li>
      <li>
        Anyone holding the QR can use it, and it works for one person. Do not share or post it.
      </li>
      <li>You can leave and come back in if the staff scan you out and in again.</li>
      <li>The organiser may refuse entry for safety, or if the age limit shown is not met.</li>
    </ul>
    <h2>Price and payment</h2>
    <p>
      You pay the price shown before payment. An organiser may add platform charges to the ticket
      price; they are shown as a separate line before you pay. Online payments are handled by
      Razorpay. Organisers may also sell tickets in person for cash.
    </p>
    <h2>Changes</h2>
    <p>
      An organiser may change the date, time or venue. Your ticket link always shows the latest
      details, so check it before you travel.
    </p>
  </Policy>
);

export const PrivacyPage = () => (
  <Policy title="Privacy">
    <h2>What we keep</h2>
    <ul>
      <li>The name and phone number you give when booking, and your tickets.</li>
      <li>When each ticket was scanned at the gate.</li>
      <li>
        The status of your payment. Card, UPI and bank details go to Razorpay; we never see them.
      </li>
    </ul>
    <h2>How we use it</h2>
    <ul>
      <li>To issue your tickets, check them at the gate and refund a cancelled event.</li>
      <li>To send your tickets on WhatsApp, only if you ask for that.</li>
      <li>
        To email your tickets, only if you ask. The address is used for that email and not saved
        with your booking.
      </li>
    </ul>
    <h2>Who sees it</h2>
    <p>
      We and the organiser of your event can see your name, phone number and booking. Gate staff see
      only the name, ticket type and seat. We do not sell your details.
    </p>
    <h2>Your choice</h2>
    <p>
      Contact us to see, correct or delete your details. We may have to keep payment records that
      the law requires.
    </p>
  </Policy>
);

export const RefundsPage = () => (
  <Policy title="Refunds and cancellations">
    <h2>Tickets are not refundable</h2>
    <p>
      Once booked, a ticket cannot be cancelled, refunded or exchanged, also if you cannot attend.
    </p>
    <h2>If the event is cancelled</h2>
    <ul>
      <li>
        <b>Paid online:</b> you get the full amount back automatically, platform charges included,
        the way you paid. Banks usually take 5 to 7 working days.
      </li>
      <li>
        <b>Paid in cash:</b> the organiser who sold you the ticket returns the money.
      </li>
    </ul>
    <h2>If money left your account but you got no ticket</h2>
    <p>
      This can happen when the seats run out while you pay. The full amount is refunded
      automatically.
    </p>
    <h2>If the date or venue changes</h2>
    <p>Your ticket stays valid for the new date or venue.</p>
    <h2>Delivery</h2>
    <p>Tickets are digital. They open on your booking page right after payment.</p>
  </Policy>
);
