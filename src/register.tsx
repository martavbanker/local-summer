import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { TestRegistration, useTestCheckoutAvailable, hasProductionCheckout } from './components/TestRegistration';
import './index.css';
import { LiveTrial } from './components/LiveTrial';

const waitlistUrl = '/#waitlist';
const buttonStyle = 'inline-flex min-h-12 w-full items-center justify-center justify-self-center rounded-full border px-6 py-3 text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#016278] md:w-auto';
const tileStyle = 'grid min-w-0 content-start gap-6 rounded-3xl border border-[#016278]/20 px-6 py-8 text-center sm:px-10 md:py-10';

function RegistrationPage() {
  const testAvailable = useTestCheckoutAvailable();
  const productionAvailable = useTestCheckoutAvailable(true);
  const productionReturn = location.origin === 'https://www.alocalsummer.com' && (new URLSearchParams(location.search).get('payment') === 'return' || hasProductionCheckout());
  const production = productionAvailable || productionReturn;
  const checkoutAvailable = testAvailable || production;
  const layoutStyle = checkoutAvailable ? tileStyle : `${tileStyle} md:row-span-3 md:grid-rows-subgrid`;
  return (
    <div className="flex min-h-screen flex-col bg-[#F8F6F0] font-sans text-[#132E2D] antialiased selection:bg-[#7ED2C8]">
      <Header homePath="/" />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-32 pb-20 sm:px-6 sm:pt-40 lg:px-8">
        <div className="mb-10 space-y-3 text-center sm:mb-12">
          <h1 className="font-serif text-4xl font-normal tracking-tight text-[#016278] sm:text-6xl">
            Your summer in Mallorca starts here.
          </h1>
          <p className="text-base text-[#5A5A40] sm:text-lg">
            Summer 2027 · June 20 – July 17
          </p>
        </div>

        <div className={checkoutAvailable ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'grid gap-6 md:grid-cols-2'}>
          <section className={layoutStyle + ' bg-[#F5F0E6]'}>
            <div className="space-y-2">
              <h2 className="font-serif text-3xl text-[#016278] sm:text-4xl">Ready to join us?</h2>
              <p className="text-[#5A5A40]">Secure your family's spot for Summer 2027.</p>
            </div>
            {checkoutAvailable ? (
              <TestRegistration key={production ? 'production' : 'test'} production={production} />
            ) : (
              <button
                type="button"
                disabled
                aria-describedby="registration-status"
                className={buttonStyle + ' cursor-not-allowed border-[#016278] bg-[#016278] text-white'}
              >
                Register now
              </button>
            )}
            <div className="mx-auto max-w-sm space-y-3 text-sm leading-relaxed text-[#5A5A40]">
              {!checkoutAvailable && <p>The community fee is €2,000 per family and covers one community event per week throughout the program.</p>}
              {!checkoutAvailable && (
                <p id="registration-status" className="font-semibold">Online registration is not yet available.</p>
              )}
            </div>
          </section>

          <section className={layoutStyle + ' bg-[#FDFBF7]'}>
            <div className="space-y-2">
              <h2 className="font-serif text-3xl text-[#016278] sm:text-4xl">Still exploring?</h2>
              <p className="text-[#5A5A40]">Not quite ready to register?</p>
            </div>
            <a
              href={waitlistUrl}
              className={buttonStyle + ' border-[#016278] text-[#016278] hover:bg-[#F5F0E6]'}
            >
              Join waitlist
            </a>
            <p className="mx-auto max-w-sm text-sm leading-relaxed text-[#5A5A40]">
              Join our waitlist to receive updates and learn more about our Summer 2027 experience.
            </p>
          </section>
        </div>
      </main>
      <Footer homePath="/" onJoinWaitlist={() => window.location.assign(waitlistUrl)} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.origin === 'https://www.alocalsummer.com' && new URLSearchParams(location.search).get('trial') === '1' ? <LiveTrial /> : <RegistrationPage />}
  </StrictMode>,
);
