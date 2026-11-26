import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Privacy Policy – CrossFit Tracker',
}

// TODO: replace with the contact address you want to publish for privacy requests.
const CONTACT_EMAIL = 'marco.lanza14@gmail.com'
const LAST_UPDATED = '26 November 2026'

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-gray-950 text-gray-300">
      <div className="px-4 py-10 max-w-2xl mx-auto space-y-6 text-sm leading-relaxed">
        <header>
          <h1 className="text-2xl font-bold text-orange-500">Privacy Policy</h1>
          <p className="text-gray-500 mt-1">Last updated: {LAST_UPDATED}</p>
        </header>

        <p>
          CrossFit Tracker (&quot;the app&quot;) is a personal training log. It lets you record daily
          workouts (WODs) and results and get AI-generated coaching feedback. This policy
          explains what data the app collects, how it is used and what choices you have.
        </p>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">Data we collect</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Account data:</strong> the email address you use to sign in.</li>
            <li><strong>Training data you enter:</strong> workouts, results, notes, benchmarks and personal records, and feedback on predictions.</li>
            <li>
              <strong>WHOOP data (only if you connect your WHOOP account):</strong> workout data
              (strain, heart rate, time in heart rate zones, energy expenditure, timestamps),
              recovery (recovery score, heart rate variability, resting heart rate), sleep
              performance and daily cycle strain. The app only reads this data. It never writes
              to your WHOOP account.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">How we use it</h2>
          <p>
            Your data is used only to provide the app&apos;s features: storing your training
            history, matching WHOOP sessions to logged workouts, and generating personalized
            recommendations and feedback on your performance. We do not sell your data, use it for
            advertising or share it with third parties, except the service providers listed below.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">Service providers</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Supabase</strong> hosts the app&apos;s database and authentication.</li>
            <li>
              <strong>Anthropic</strong> provides the AI model that generates recommendations and
              feedback. The relevant workout, result and WHOOP data is sent to Anthropic&apos;s API
              when feedback is generated. Anthropic does not use API data to train its models.
            </li>
            <li><strong>WHOOP</strong> is the source of WHOOP data, accessed through its official API with your authorization.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">Storage and security</h2>
          <p>
            Data is stored in a Supabase database with row-level security, so each user can only
            access their own records. WHOOP access tokens are stored server-side only and are never
            exposed to the browser.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">Your choices</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>You can disconnect WHOOP at any time from your profile page. This deletes the stored WHOOP access tokens. You can also revoke access from the WHOOP app.</li>
            <li>You can ask for your account and all associated data to be deleted by contacting us.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-white">Contact</h2>
          <p>
            For questions or data requests, email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-orange-400 hover:underline">{CONTACT_EMAIL}</a>.
          </p>
        </section>
      </div>
    </main>
  )
}
