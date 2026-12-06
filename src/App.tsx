import { useEffect } from 'react';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { Pillars } from './components/Pillars';
import { Accommodation } from './components/Accommodation';
import { TheCamp } from './components/TheCamp';
import { WhySpain } from './components/WhySpain';
import { IncludedServices } from './components/IncludedServices';
import { DayInLife } from './components/DayInLife';
import { AboutUs } from './components/AboutUs';
import { FirstEditionCallout } from './components/FirstEditionCallout';
import { WaitlistSection } from './components/WaitlistSection';
import { FaqSection } from './components/FaqSection';
import { Footer } from './components/Footer';

export default function App() {
  useEffect(() => {
    const section = document.getElementById(window.location.hash.slice(1));
    section?.scrollIntoView({ behavior: 'instant' });
  }, []);

  const handleScrollToWaitlist = () => {
    const element = document.getElementById('waitlist');
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
      // Focus first input field after scrolling completes
      setTimeout(() => {
        const input = document.getElementById('firstName');
        if (input) {
          input.focus();
        }
      }, 500);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F6F0] text-[#132E2D] font-sans antialiased overflow-x-hidden selection:bg-[#7ED2C8] selection:text-[#132E2D]">
      <Header />
      
      <main>
        {/* Hero Section with Spanish Mediterranean landscape */}
        <Hero />

        <section id="experience-mallorca" aria-labelledby="experience-mallorca-title" className="scroll-mt-24">
          <span id="pillars" className="block scroll-mt-24" aria-hidden="true" />
          <Pillars />
          <WhySpain onJoinWaitlist={handleScrollToWaitlist} />
          <DayInLife />
        </section>

        {/* What's Included / No tourist traps */}
<IncludedServices />

{/* The Camp: Agora Portals International School */}
<TheCamp onJoinWaitlist={handleScrollToWaitlist} />

        <Accommodation />

        {/* About Us: Marta & Pilar story */}
        <AboutUs />

        {/* First Edition Callout */}
        <FirstEditionCallout onJoinWaitlist={handleScrollToWaitlist} />

        {/* FAQ Section */}
        <FaqSection />

        {/* Waitlist Sign-up Form integrated directly into the footer area */}
        <WaitlistSection />
      </main>

      <Footer onJoinWaitlist={handleScrollToWaitlist} />
    </div>
  );
}

