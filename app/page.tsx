import { getLanguage } from "@/lib/i18n/server";
import { NavBar } from "@/components/landing/NavBar";
import { Hero } from "@/components/landing/Hero";
import { BuiltFor } from "@/components/landing/BuiltFor";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { Features } from "@/components/landing/Features";
import { ClientExperience } from "@/components/landing/ClientExperience";
import { Pricing } from "@/components/landing/Pricing";
import { TryIt } from "@/components/landing/TryIt";
import { Video } from "@/components/landing/Video";
import { Why } from "@/components/landing/Why";
import { Faq, landingFaq } from "@/components/landing/Faq";
import { JsonLd } from "@/components/landing/JsonLd";
import { FinalCta } from "@/components/landing/FinalCta";
import { Footer } from "@/components/landing/Footer";
import { getPublicPlans } from "@/lib/server/public-plans";

/**
 * The landing page (Concept B, "Cinematic Dark"). It replaced the original single-file landing in S6-14; the sections live in
 * components/landing and are server-rendered in the visitor's language, with the pricing read from the admin's public plans.
 */
export default async function LandingPage() {
  const [{ dictionary: t }, plans] = await Promise.all([getLanguage(), getPublicPlans()]);
  return (
    <div className="relative bg-canvas font-display text-fg [&_section[id]]:scroll-mt-28">
      <JsonLd t={t} plans={plans} faq={landingFaq(t).map(({ question, answer }) => ({ question, answer }))} />
      <NavBar />
      <main>
        <Hero t={t} />
        <TryIt />
        <BuiltFor t={t} />
        <HowItWorks t={t} />
        <Video />
        <Features t={t} />
        <ClientExperience t={t} />
        <Why t={t} />
        <Pricing t={t} plans={plans} />
        <Faq t={t} />
        <FinalCta t={t} />
      </main>
      <Footer t={t} />
    </div>
  );
}
