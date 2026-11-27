import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  Copy,
  FileText,
  Globe,
  GraduationCap,
  Layers,
  Lock,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Moon,
  Palette,
  Phone,
  Printer,
  RefreshCw,
  ScanLine,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import { PressLogo } from './components/PressLogo';
import { PrintOrderWizard } from './components/PrintOrderWizard';
import { ResilientImage } from './components/ResilientImage';
import { COPY } from './i18n/translations';
import {
  DEFAULT_PRICING,
  type Language,
  type PricingConfig,
  type ServiceType,
} from './types';

const ASSETS = {
  hero: '/src/assets/images/hero_printing_press_1795808339345.jpg',
  notes: '/src/assets/images/service_academic_notes_1795808338756.jpg',
  thesis: '/src/assets/images/service_thesis_binding_1795808340050.jpg',
  posters: '/src/assets/images/service_posters_banners_1795808340351.jpg',
  gallery: '/src/assets/images/gallery_print_showcase_1795808341197.jpg',
  workshop: '/src/assets/images/campus_press_workshop_1795808341305.jpg',
};

const PHONE_DISPLAY = '+964 774 944 0964';
const PHONE_HREF = 'tel:+9647749440964';
const WHATSAPP_HREF = 'https://wa.me/9647749440964';
const EMAIL_ADDRESS = 'alqadidiyaprit@gmail.com';
const EMAIL_HREF = 'mailto:alqadidiyaprit@gmail.com';

export default function App() {
  const [lang, setLang] = useState<Language>('ar');
  const [darkMode, setDarkMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const [pricing, setPricing] = useState<PricingConfig>(DEFAULT_PRICING);
  const [customLogoUrl, setCustomLogoUrl] = useState<string | null>(null);
  const [preselectedService, setPreselectedService] = useState<ServiceType | null>(
    null
  );
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    title: string;
  } | null>(null);

  // Contact form state
  const [contactForm, setContactForm] = useState({
    name: '',
    phone: '',
    message: '',
    honeypot: '',
  });
  const [contactChallenge, setContactChallenge] = useState<{
    token: string;
    a: number;
    b: number;
  } | null>(null);
  const [contactChallengeAnswer, setContactChallengeAnswer] = useState('');
  const [contactSending, setContactSending] = useState(false);
  const [contactStatus, setContactStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const t = COPY[lang];

  // Sync HTML dir/lang & dark mode
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Load live pricing and check if custom logo exists
  useEffect(() => {
    fetch('/api/pricing')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setPricing(data as PricingConfig);
      })
      .catch(() => {});

    fetch('/api/logo', { method: 'HEAD' })
      .then((r) => {
        if (r.ok) {
          const url = `/api/logo?t=${Date.now()}`;
          setCustomLogoUrl(url);
          const fav = document.getElementById('dynamic-favicon') as HTMLLinkElement | null;
          if (fav) fav.href = url;
        }
      })
      .catch(() => {});
  }, []);

  const fetchContactChallenge = useCallback(async () => {
    try {
      const res = await fetch('/api/security/challenge');
      if (res.ok) {
        const data = (await res.json()) as {
          token: string;
          a: number;
          b: number;
        };
        setContactChallenge(data);
        setContactChallengeAnswer('');
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchContactChallenge();
  }, [fetchContactChallenge]);

  const handleSelectServiceAndOrder = (service: ServiceType) => {
    setPreselectedService(service);
    const el = document.getElementById('order');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactStatus(null);
    setContactSending(true);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactForm.name,
          phone: contactForm.phone,
          message: contactForm.message,
          website: contactForm.honeypot,
          challengeToken: contactChallenge?.token,
          challengeAnswer: contactChallengeAnswer,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setContactStatus({
          type: 'error',
          text: data.error || 'تعذر إرسال الرسالة.',
        });
        fetchContactChallenge();
        return;
      }
      setContactStatus({ type: 'success', text: t.contact.successMsg });
      setContactForm({ name: '', phone: '', message: '', honeypot: '' });
      fetchContactChallenge();
    } catch {
      setContactStatus({
        type: 'error',
        text: 'تعذر الاتصال بالخادم، يرجى المحاولة لاحقاً.',
      });
    } finally {
      setContactSending(false);
    }
  };

  const serviceVisuals: Record<
    string,
    { image?: string; icon: typeof Printer }
  > = {
    notes: { image: ASSETS.notes, icon: FileText },
    thesis: { image: ASSETS.thesis, icon: BookOpen },
    posters: { image: ASSETS.posters, icon: Layers },
    covers: { image: ASSETS.thesis, icon: Sparkles },
    cards: { image: ASSETS.gallery, icon: Copy },
    photos: { image: ASSETS.gallery, icon: Camera },
    scan: { image: ASSETS.workshop, icon: ScanLine },
    color: { image: ASSETS.posters, icon: Palette },
  };

  const galleryItems = [
    {
      src: ASSETS.thesis,
      title: t.gallery.items[0].title,
      meta: t.gallery.items[0].meta,
    },
    {
      src: ASSETS.notes,
      title: t.gallery.items[1].title,
      meta: t.gallery.items[1].meta,
    },
    {
      src: ASSETS.posters,
      title: t.gallery.items[2].title,
      meta: t.gallery.items[2].meta,
    },
    {
      src: ASSETS.gallery,
      title: t.gallery.items[3].title,
      meta: t.gallery.items[3].meta,
    },
  ];

  const whyIcons = [Award, Zap, Sparkles, Palette, MapPin];

  return (
    <div className="min-h-screen bg-[#F7F9FC] dark:bg-[#091322] text-[#0B1B32] dark:text-neutral-100 transition-colors">
      {/* Sticky Header */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#091322]/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Logo & Single-line Wordmark */}
          <a
            href="#home"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <PressLogo customLogoUrl={customLogoUrl} size="sm" />
            <span className="font-display font-bold text-base sm:text-lg tracking-tight text-[#0B1B32] dark:text-white">
              {t.brandName}
            </span>
          </a>

          {/* Zone 2: Navigation Links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-neutral-600 dark:text-neutral-300">
            <a
              href="#home"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.home}
            </a>
            <a
              href="#services"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.services}
            </a>
            <a
              href="#order"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.order}
            </a>
            <a
              href="#gallery"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.gallery}
            </a>
            <a
              href="#about"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.about}
            </a>
            <a
              href="#contact"
              className="hover:text-[#0E3263] dark:hover:text-[#199AD6] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.contact}
            </a>
          </nav>

          {/* Zone 3: Primary CTA + Utility Triggers */}
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={PHONE_HREF}
              dir="ltr"
              className="hidden xl:inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums text-neutral-600 dark:text-neutral-300 hover:text-[#0E3263] dark:hover:text-[#199AD6] px-2 py-1.5 whitespace-nowrap"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>{PHONE_DISPLAY}</span>
            </a>

            <button
              type="button"
              onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
              aria-label="Toggle language"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'EN' : 'ع'}</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              aria-label="Toggle dark mode"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-[#199AD6]" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <a
              href="#order"
              className="hidden sm:inline-flex items-center justify-center px-4 py-2 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0"
            >
              {t.ctaOrderNow}
            </a>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 rounded-lg text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#091322] px-4 py-4 space-y-2">
            {[
              { href: '#home', label: t.nav.home },
              { href: '#services', label: t.nav.services },
              { href: '#order', label: t.nav.order },
              { href: '#gallery', label: t.nav.gallery },
              { href: '#about', label: t.nav.about },
              { href: '#contact', label: t.nav.contact },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 px-3 rounded-lg text-sm font-semibold text-[#0B1B32] dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                {item.label}
              </a>
            ))}
            <div className="pt-2 flex items-center justify-between gap-3 border-t border-neutral-200 dark:border-neutral-800">
              <a
                href={PHONE_HREF}
                dir="ltr"
                className="text-xs font-semibold tabular-nums text-[#0E3263] dark:text-[#38BDF8]"
              >
                {PHONE_DISPLAY}
              </a>
              <a
                href="#order"
                onClick={() => setMobileMenuOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#0E3263] text-white text-xs font-bold"
              >
                {t.ctaOrderNow}
              </a>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* Hero Section */}
        <section
          id="home"
          className="relative overflow-hidden border-b border-neutral-200 dark:border-neutral-800"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8]">
                  {t.hero.kicker}
                </p>
                <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-[1.2] text-[#0B1B32] dark:text-white text-balance">
                  {t.hero.title}
                </h1>
                <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-xl">
                  {t.hero.subtitle}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <a
                    href="#order"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white font-bold text-sm sm:text-base transition-colors whitespace-nowrap"
                  >
                    <span>{t.hero.primaryCta}</span>
                  </a>
                  <a
                    href="#contact"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white font-semibold text-sm sm:text-base transition-colors whitespace-nowrap"
                  >
                    <span>{t.hero.secondaryCta}</span>
                  </a>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="relative h-72 sm:h-96 lg:h-full min-h-[340px] rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 shadow-sm">
                  <ResilientImage
                    src={ASSETS.hero}
                    alt={t.brandName}
                    eager
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#091322]/75 via-transparent to-transparent" />
                  <div className="absolute bottom-4 inset-x-4 flex items-center justify-between gap-4 text-white text-xs sm:text-sm">
                    <span className="font-semibold">{t.brandName}</span>
                    <span dir="ltr" className="font-mono tabular-nums text-white/90">
                      {PHONE_DISPLAY}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-Width Key Facts Strip Below Hero Split */}
            <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-neutral-200 dark:border-neutral-800 pt-8">
              <div>
                <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                  {t.hero.statTurnaroundLabel}
                </span>
                <span className="text-base font-bold text-[#0B1B32] dark:text-white mt-0.5 block">
                  {t.hero.statTurnaroundValue}
                </span>
              </div>
              <div>
                <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                  {t.hero.statLocationLabel}
                </span>
                <span className="text-base font-bold text-[#0B1B32] dark:text-white mt-0.5 block">
                  {t.hero.statLocationValue}
                </span>
              </div>
              <div>
                <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                  {t.hero.statFormatsLabel}
                </span>
                <span
                  dir="ltr"
                  className="text-base font-bold font-mono text-[#0E3263] dark:text-[#38BDF8] mt-0.5 inline-block"
                >
                  {t.hero.statFormatsValue}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Services Section */}
        <section id="services" className="py-16 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-10 sm:mb-12">
              <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                {t.servicesSection.kicker}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-[#0B1B32] dark:text-white text-balance">
                {t.servicesSection.title}
              </h2>
              <p className="mt-3 text-neutral-600 dark:text-neutral-300 leading-relaxed">
                {t.servicesSection.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {t.servicesSection.items.map((srv, idx) => {
                const visual = serviceVisuals[srv.id] || { icon: Printer };
                const Icon = visual.icon;
                const mappedServiceType: ServiceType =
                  srv.id === 'scan' || srv.id === 'color' ? 'notes' : srv.id;

                return (
                  <article
                    key={srv.id}
                    className="group bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div>
                      <div className="aspect-[4/3] bg-neutral-100 dark:bg-[#091322] overflow-hidden relative">
                        {visual.image && idx < 6 ? (
                          <ResilientImage
                            src={visual.image}
                            alt={srv.title}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#0E3263]/10 via-transparent to-[#199AD6]/15">
                            <Icon className="w-12 h-12 text-[#0E3263] dark:text-[#38BDF8]" />
                          </div>
                        )}
                      </div>

                      <div className="p-5">
                        <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 mb-2">
                          <span className="font-mono tabular-nums font-semibold">
                            {srv.num}
                          </span>
                          <Icon className="w-4 h-4 text-[#0E3263] dark:text-[#38BDF8]" />
                        </div>
                        <h3 className="text-base font-bold text-[#0B1B32] dark:text-white leading-snug">
                          {srv.title}
                        </h3>
                        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                          {srv.desc}
                        </p>
                      </div>
                    </div>

                    <div className="px-5 pb-5">
                      <button
                        type="button"
                        onClick={() => handleSelectServiceAndOrder(mappedServiceType)}
                        className="w-full py-2.5 px-4 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold text-[#0E3263] dark:text-[#38BDF8] hover:bg-[#0E3263] hover:text-white hover:border-[#0E3263] dark:hover:bg-[#199AD6] dark:hover:text-[#0B1B32] transition-colors"
                      >
                        {t.servicesSection.orderServiceBtn}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Institutional & Bulk Supply Section (Schools, Institutes & Gov Departments) */}
            <div className="mt-10 bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 sm:p-8 lg:p-10">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-neutral-200 dark:border-neutral-800">
                <div className="max-w-2xl">
                  <p className="text-xs sm:text-sm font-semibold text-[#199AD6] mb-2">
                    {t.institutionalSupply.kicker}
                  </p>
                  <h3 className="font-display text-xl sm:text-2xl lg:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                    {t.institutionalSupply.title}
                  </h3>
                  <p className="mt-2.5 text-sm sm:text-base text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {t.institutionalSupply.subtitle}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectServiceAndOrder('institutional')}
                  className="inline-flex items-center justify-center px-6 py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-bold transition-colors whitespace-nowrap shrink-0"
                >
                  {t.institutionalSupply.ctaBtn}
                </button>
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                {t.institutionalSupply.pillars.map((pillar, idx) => {
                  const PillarIcon =
                    idx === 0
                      ? BookOpen
                      : idx === 1
                        ? GraduationCap
                        : idx === 2
                          ? Building2
                          : ClipboardList;
                  return (
                    <div
                      key={pillar.num}
                      className="p-5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div className="w-10 h-10 rounded-xl bg-[#0E3263]/10 dark:bg-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] flex items-center justify-center">
                          <PillarIcon className="w-5 h-5" />
                        </div>
                        <span className="font-mono text-xs font-bold tabular-nums text-neutral-400">
                          {pillar.num}
                        </span>
                      </div>
                      <h4 className="text-base font-bold text-[#0B1B32] dark:text-white">
                        {pillar.title}
                      </h4>
                      <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                        {pillar.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* How It Works Section */}
        <section className="py-16 sm:py-20 bg-white dark:bg-[#0D1B2E] border-y border-neutral-200 dark:border-neutral-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5">
                <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                  {t.howItWorks.kicker}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                  {t.howItWorks.title}
                </h2>
                <p className="mt-3 text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {t.howItWorks.subtitle}
                </p>
                <div className="mt-6 rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 aspect-video">
                  <ResilientImage
                    src={ASSETS.workshop}
                    alt={t.howItWorks.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
                {t.howItWorks.steps.map((stepItem) => (
                  <div
                    key={stepItem.num}
                    className="p-6 rounded-2xl bg-[#F7F9FC] dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 space-y-3"
                  >
                    <span className="font-display text-2xl font-extrabold text-[#199AD6] tabular-nums block">
                      {stepItem.num}
                    </span>
                    <h3 className="text-lg font-bold text-[#0B1B32] dark:text-white">
                      {stepItem.title}
                    </h3>
                    <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {stepItem.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Main Print Order Wizard Section */}
        <section id="order" className="py-16 sm:py-24">
          <div className="max-w-5xl mx-auto px-4 sm:px-6">
            <div className="text-center max-w-2xl mx-auto mb-10">
              <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                {t.orderWizard.kicker}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-[#0B1B32] dark:text-white text-balance">
                {t.orderWizard.title}
              </h2>
              <p className="mt-3 text-neutral-600 dark:text-neutral-300 leading-relaxed">
                {t.orderWizard.subtitle}
              </p>
            </div>

            <PrintOrderWizard
              lang={lang}
              pricing={pricing}
              preselectedService={preselectedService}
              customLogoUrl={customLogoUrl}
            />
          </div>
        </section>

        {/* Gallery Section */}
        <section
          id="gallery"
          className="py-16 sm:py-20 bg-white dark:bg-[#0D1B2E] border-y border-neutral-200 dark:border-neutral-800"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-10">
              <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                {t.gallery.kicker}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                {t.gallery.title}
              </h2>
              <p className="mt-3 text-neutral-600 dark:text-neutral-300">
                {t.gallery.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {galleryItems.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() =>
                    setLightboxImage({ src: item.src, title: item.title })
                  }
                  className="text-start group rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-[#F7F9FC] dark:bg-[#112238] focus-visible:outline-2 focus-visible:outline-[#0E3263]"
                >
                  <div className="aspect-[4/3] overflow-hidden">
                    <ResilientImage
                      src={item.src}
                      alt={item.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>
                  <div className="p-4">
                    <h3 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                      {item.title}
                    </h3>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                      {item.meta}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Why Us / About Us Section */}
        <section id="about" className="py-16 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5">
                <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                  {t.whyUs.kicker}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                  {t.whyUs.title}
                </h2>
                <p className="mt-4 text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {t.whyUs.subtitle}
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {t.whyUs.reasons.map((reason, idx) => {
                  const Icon = whyIcons[idx] || CheckCircle2;
                  return (
                    <div
                      key={reason.title}
                      className={`p-5 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 ${
                        idx === t.whyUs.reasons.length - 1 ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        <div className="w-10 h-10 rounded-xl bg-[#0E3263]/10 dark:bg-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-[#0B1B32] dark:text-white">
                            {reason.title}
                          </h3>
                          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                            {reason.desc}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Testimonials Marquee */}
        <section className="py-14 sm:py-16 bg-[#0E3263] text-white overflow-hidden">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 mb-8">
            <p className="text-xs sm:text-sm font-semibold text-[#199AD6] mb-1">
              {t.testimonials.kicker}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-balance">
              {t.testimonials.title}
            </h2>
          </div>

          <div className="relative flex overflow-hidden">
            <div
              className={`flex gap-5 shrink-0 ${
                lang === 'ar' ? 'animate-marquee-rtl' : 'animate-marquee-ltr'
              }`}
            >
              {[...t.testimonials.items, ...t.testimonials.items].map(
                (review, idx) => (
                  <blockquote
                    key={`${review.name}-${idx}`}
                    className="w-80 sm:w-96 shrink-0 rounded-2xl bg-white/10 border border-white/15 p-6 flex flex-col justify-between"
                  >
                    <p className="text-sm leading-relaxed text-white/95">
                      “{review.quote}”
                    </p>
                    <footer className="mt-4 pt-3 border-t border-white/15">
                      <cite className="not-italic font-bold text-sm block text-white">
                        {review.name}
                      </cite>
                      <span className="text-xs text-[#7DD3FC]">{review.role}</span>
                    </footer>
                  </blockquote>
                )
              )}
            </div>
          </div>
        </section>

        {/* FAQ Accordion */}
        <section className="py-16 sm:py-20 bg-white dark:bg-[#0D1B2E] border-b border-neutral-200 dark:border-neutral-800">
          <div className="max-w-3xl mx-auto px-4 sm:px-6">
            <div className="text-center mb-10">
              <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                {t.faq.kicker}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                {t.faq.title}
              </h2>
            </div>

            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden bg-[#F7F9FC] dark:bg-[#112238]">
              {t.faq.items.map((faq, idx) => {
                const open = openFaqIndex === idx;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(open ? null : idx)}
                      aria-expanded={open}
                      className="w-full flex items-center justify-between gap-4 p-5 text-start font-bold text-sm sm:text-base text-[#0B1B32] dark:text-white hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40 transition-colors"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`w-5 h-5 shrink-0 text-neutral-500 transition-transform duration-200 ${
                          open ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {open && (
                      <div className="px-5 pb-5 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                        {faq.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Contact + Map + Quick Buttons Section */}
        <section id="contact" className="py-16 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-10">
              <p className="text-xs sm:text-sm font-semibold text-[#0E3263] dark:text-[#38BDF8] mb-2">
                {t.contact.kicker}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white text-balance">
                {t.contact.title}
              </h2>
              <p className="mt-3 text-neutral-600 dark:text-neutral-300">
                {t.contact.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              {/* Contact Info & Map */}
              <div className="lg:col-span-6 space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800">
                    <MapPin className="w-5 h-5 text-[#0E3263] dark:text-[#38BDF8] mb-2" />
                    <span className="text-xs text-neutral-500 block">
                      {t.contact.addressLabel}
                    </span>
                    <span className="text-sm font-bold text-[#0B1B32] dark:text-white mt-1 block">
                      {t.contact.addressValue}
                    </span>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800">
                    <Clock className="w-5 h-5 text-[#0E3263] dark:text-[#38BDF8] mb-2" />
                    <span className="text-xs text-neutral-500 block">
                      {t.contact.hoursLabel}
                    </span>
                    <span className="text-sm font-bold text-[#0B1B32] dark:text-white mt-1 block">
                      {t.contact.hoursValue}
                    </span>
                  </div>

                  <a
                    href={PHONE_HREF}
                    className="p-5 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 hover:border-[#0E3263] transition-colors"
                  >
                    <Phone className="w-5 h-5 text-[#0E3263] dark:text-[#38BDF8] mb-2" />
                    <span className="text-xs text-neutral-500 block">
                      {t.contact.phoneLabel}
                    </span>
                    <span
                      dir="ltr"
                      className="text-sm font-bold tabular-nums text-[#0B1B32] dark:text-white mt-1 inline-block"
                    >
                      {PHONE_DISPLAY}
                    </span>
                  </a>

                  <a
                    href={EMAIL_HREF}
                    className="p-5 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 hover:border-[#0E3263] transition-colors"
                  >
                    <Mail className="w-5 h-5 text-[#0E3263] dark:text-[#38BDF8] mb-2" />
                    <span className="text-xs text-neutral-500 block">
                      {t.contact.emailLabel}
                    </span>
                    <span
                      dir="ltr"
                      className="text-sm font-bold text-[#0B1B32] dark:text-white mt-1 inline-block truncate max-w-full"
                    >
                      {EMAIL_ADDRESS}
                    </span>
                  </a>
                </div>

                {/* Map Embed of University of Al-Qadisiyah, Diwaniyah */}
                <div className="rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#112238]">
                  <iframe
                    title={t.contact.mapTitle}
                    loading="lazy"
                    className="w-full h-60 border-0"
                    src="https://www.openstreetmap.org/export/embed.html?bbox=44.8800%2C31.9650%2C44.9400%2C32.0100&layer=mapnik&marker=31.9885%2C44.9095"
                  />
                  <div className="p-3.5 flex items-center justify-between gap-3 border-t border-neutral-200 dark:border-neutral-800 text-xs">
                    <span className="font-semibold text-neutral-600 dark:text-neutral-300">
                      {t.contact.addressValue}
                    </span>
                    <a
                      href="https://maps.google.com/?q=University+of+Al-Qadisiyah,Diwaniyah,Iraq"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-[#0E3263] dark:text-[#38BDF8] hover:underline whitespace-nowrap"
                    >
                      {t.contact.openMapBtn}
                    </a>
                  </div>
                </div>
              </div>

              {/* Simple Contact Form */}
              <div className="lg:col-span-6">
                <form
                  onSubmit={handleContactSubmit}
                  className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 space-y-5"
                >
                  <h3 className="text-xl font-bold text-[#0B1B32] dark:text-white">
                    {t.contact.formTitle}
                  </h3>

                  <div className="hidden" aria-hidden="true">
                    <input
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={contactForm.honeypot}
                      onChange={(e) =>
                        setContactForm((f) => ({ ...f, honeypot: e.target.value }))
                      }
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                      {t.contact.nameLabel}
                    </label>
                    <input
                      type="text"
                      required
                      value={contactForm.name}
                      onChange={(e) =>
                        setContactForm((f) => ({ ...f, name: e.target.value }))
                      }
                      className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-[#F7F9FC] dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263]"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                      {t.contact.phoneInputLabel}
                    </label>
                    <input
                      type="tel"
                      dir="ltr"
                      required
                      value={contactForm.phone}
                      onChange={(e) =>
                        setContactForm((f) => ({ ...f, phone: e.target.value }))
                      }
                      placeholder="077xxxxxxxx"
                      className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-[#F7F9FC] dark:bg-[#091322] px-4 py-3 text-sm tabular-nums text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263]"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                      {t.contact.messageLabel}
                    </label>
                    <textarea
                      rows={4}
                      required
                      value={contactForm.message}
                      onChange={(e) =>
                        setContactForm((f) => ({ ...f, message: e.target.value }))
                      }
                      className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-[#F7F9FC] dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263]"
                    />
                  </div>

                  {contactChallenge && (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#0B1B32] dark:text-white">
                        <ShieldCheck className="w-4 h-4 text-[#0E3263] dark:text-[#38BDF8]" />
                        <span>
                          {t.orderWizard.captchaQuestion(
                            contactChallenge.a,
                            contactChallenge.b
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          required
                          value={contactChallengeAnswer}
                          onChange={(e) => setContactChallengeAnswer(e.target.value)}
                          className="w-20 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#112238] px-2.5 py-1.5 text-center text-sm font-bold tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={fetchContactChallenge}
                          className="p-1.5 text-neutral-500 hover:text-[#0E3263]"
                          aria-label="Refresh verification"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {contactStatus && (
                    <div
                      className={`p-3.5 rounded-xl text-sm font-medium ${
                        contactStatus.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                          : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-900'
                      }`}
                    >
                      {contactStatus.text}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={contactSending}
                    className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white font-bold text-sm transition-colors disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {contactSending ? t.contact.sendingBtn : t.contact.sendBtn}
                    </span>
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-[#0B1B32] text-neutral-300 border-t border-neutral-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-12 gap-8">
          <div className="md:col-span-5 space-y-4">
            <div className="flex items-center gap-3">
              <PressLogo customLogoUrl={customLogoUrl} size="md" />
              <span className="font-display font-bold text-lg text-white">
                {t.brandName}
              </span>
            </div>
            <p className="text-sm text-neutral-400 leading-relaxed max-w-md">
              {t.footer.aboutText}
            </p>

            {/* Social Media Icons */}
            <div className="flex items-center gap-3 pt-1">
              <a
                href="https://facebook.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Facebook"
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-[#0E3263] text-neutral-300 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M13.5 9H16V6h-2.5C11.6 6 10 7.6 10 9.5V11H8v3h2v7h3v-7h2.5l.5-3H13V9.5c0-.3.2-.5.5-.5z" />
                </svg>
              </a>
              <a
                href="https://instagram.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-[#0E3263] text-neutral-300 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M7.5 2h9A5.5 5.5 0 0 1 22 7.5v9a5.5 5.5 0 0 1-5.5 5.5h-9A5.5 5.5 0 0 1 2 16.5v-9A5.5 5.5 0 0 1 7.5 2zm0 2A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5v-9A3.5 3.5 0 0 0 16.5 4h-9zm9.75 1.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
                </svg>
              </a>
              <a
                href="https://t.me/+9647749440964"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Telegram"
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-[#0E3263] text-neutral-300 hover:text-white flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M9.9 15.6l-.4 4.2c.6 0 .8-.2 1.1-.5l2.6-2.5 5.4 4c1 .6 1.7.3 1.9-.9l3.5-16.3c.3-1.4-.5-2-1.5-1.6L2.1 9.9C.7 10.4.7 11.2 1.8 11.6l5.2 1.6L19.1 5.6c.6-.4 1.1-.2.7.2L9.9 15.6z" />
                </svg>
              </a>
            </div>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h4 className="text-sm font-bold text-white">
              {t.footer.quickLinksTitle}
            </h4>
            <ul className="space-y-2 text-sm text-neutral-400">
              <li>
                <a href="#home" className="hover:text-white transition-colors">
                  {t.nav.home}
                </a>
              </li>
              <li>
                <a href="#services" className="hover:text-white transition-colors">
                  {t.nav.services}
                </a>
              </li>
              <li>
                <a href="#order" className="hover:text-white transition-colors">
                  {t.nav.order}
                </a>
              </li>
              <li>
                <a href="#gallery" className="hover:text-white transition-colors">
                  {t.nav.gallery}
                </a>
              </li>
              <li>
                <a href="#contact" className="hover:text-white transition-colors">
                  {t.nav.contact}
                </a>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4 space-y-3">
            <h4 className="text-sm font-bold text-white">{t.footer.contactTitle}</h4>
            <ul className="space-y-2 text-sm text-neutral-400">
              <li>{t.contact.addressValue}</li>
              <li>
                <a
                  href={PHONE_HREF}
                  dir="ltr"
                  className="tabular-nums hover:text-white transition-colors inline-block"
                >
                  {PHONE_DISPLAY}
                </a>
              </li>
              <li>
                <a
                  href={EMAIL_HREF}
                  dir="ltr"
                  className="hover:text-white transition-colors inline-block"
                >
                  {EMAIL_ADDRESS}
                </a>
              </li>
              <li className="pt-2">
                <button
                  type="button"
                  onClick={() => setAdminOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7DD3FC] hover:text-white transition-colors"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{t.footer.adminPortalBtn}</span>
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-neutral-800 py-5 px-4 sm:px-6 text-center text-xs text-neutral-500">
          {t.footer.copyright(new Date().getFullYear())}
        </div>
      </footer>

      {/* Floating Fixed WhatsApp Button */}
      <a
        href={WHATSAPP_HREF}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="WhatsApp"
        className={`fixed bottom-5 z-30 w-13 h-13 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105 ${
          lang === 'ar' ? 'left-5' : 'right-5'
        }`}
      >
        <MessageCircle className="w-6 h-6" />
      </a>

      {/* Lightbox Modal for Gallery */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl w-full bg-white dark:bg-[#112238] rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
              <span className="font-bold text-sm text-[#0B1B32] dark:text-white">
                {lightboxImage.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ResilientImage
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="w-full max-h-[75vh] object-contain bg-neutral-100 dark:bg-black"
            />
          </div>
        </div>
      )}

      {/* Admin Dashboard Modal */}
      <AdminDashboardModal
        isOpen={adminOpen}
        onClose={() => setAdminOpen(false)}
        lang={lang}
        pricing={pricing}
        onPricingUpdated={setPricing}
        customLogoUrl={customLogoUrl}
        onLogoUpdated={(url) => {
          setCustomLogoUrl(url);
          const fav = document.getElementById('dynamic-favicon') as HTMLLinkElement | null;
          if (fav) fav.href = url;
        }}
      />
    </div>
  );
}
