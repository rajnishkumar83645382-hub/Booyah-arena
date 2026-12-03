import { ExternalLink, MessageCircle } from 'lucide-react';
import { sanitizeExternalUrl } from '../lib/api';

interface WhatsAppSupportProps {
  whatsappLink: string;
}

export function WhatsAppBannerCard({ whatsappLink }: WhatsAppSupportProps) {
  const safeHref = sanitizeExternalUrl(whatsappLink);

  return (
    <section
      aria-label="Official WhatsApp Support"
      className="rounded-2xl border border-emerald-500/25 bg-[#111916] p-5 sm:p-6 transition-colors hover:border-emerald-500/40"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-xl font-bold tracking-wide text-zinc-100">
              Official WhatsApp GC &amp; Support
            </h3>
            <p className="text-sm leading-relaxed text-zinc-300">
              Facing any deposit, withdrawal, or room issue? Join our Official WhatsApp GC/Channel for instant help &amp; live room updates!
            </p>
          </div>
        </div>

        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap"
        >
          <span>Join WhatsApp GC</span>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}

export function FloatingWhatsAppButton({ whatsappLink }: WhatsAppSupportProps) {
  const safeHref = sanitizeExternalUrl(whatsappLink);

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Official WhatsApp GC & Support"
      title="Facing any deposit, withdrawal, or room issue? Join our Official WhatsApp GC/Channel"
      className="fixed bottom-20 right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full border border-emerald-400/30 bg-emerald-600 text-white shadow-lg shadow-black/50 transition-transform hover:scale-105 hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 md:bottom-6 md:right-6"
    >
      <MessageCircle className="h-6 w-6" aria-hidden="true" />
    </a>
  );
}
