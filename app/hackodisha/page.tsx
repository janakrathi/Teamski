import type { Metadata } from "next";

import Link from "next/link";

import Backdrop from "@/components/landing/Backdrop";

import Reveal from "@/components/landing/Reveal";

import {
  CONTAINER,
  EYEBROW,
  H1,
  H2,
  PRIMARY,
  SECONDARY,
  SITE_THEME,
  SiteFooter,
  SiteHeader,
  at,
} from "@/components/landing/Site";

export const metadata: Metadata = {
  title: { absolute: "Teamski × HackOdisha 6.0" },
  description:
    "HackOdisha 6.0 participants get Teamski Pro free for 6 months, and Qwen 3.8 27B inside Teamski. Set up in five minutes.",
  alternates: { canonical: "/hackodisha" },
  robots: { index: false },
};


// ==========================================
// HACKODISHA 6.0
// ==========================================
//
// The page HackOdisha shares with its participants
// (MOU, December 2026): how to use their code for 6
// months of Pro (migration 0040, until 31 December
// 2026), with Qwen built in (run on Teamski's own
// server) and an optional free Groq or Gemini key for
// bigger models. The code itself is never on this page
// or in this repository: HackOdisha sends it to
// participants.
//

const STEPS = [
  {
    title: "Create your team's project",
    body: "One person signs up and creates a project named after your team. That person is the project's owner.",
  },
  {
    title: "Apply your HackOdisha code",
    body: "Your code is in HackOdisha's participant email and Discord. Open Agent settings → Plan, type it under “Have a code?” and press Apply. You get Pro free for 6 months, and the project you own becomes a Pro project.",
  },
  {
    title: "Invite your team",
    body: "Agent settings → People. Add teammates by email or @username. Each teammate applies the same code in their own Agent settings → Plan, so everyone on the team has Pro.",
  },
  {
    title: "Even better models (optional)",
    body: "Get a free key from console.groq.com/keys or aistudio.google.com/apikey (about 2 minutes) and paste it in Agent settings → AI. A Gemini key also reads pictures.",
  },
];

const RULES = [
  "Use your code by 31 December 2026. Keep it within HackOdisha: it's for participants only.",
  "Everyone on the team applies the code once, in their own account. Pro is per person, and everyone working in a Pro project needs it.",
  "6 months of Pro from the day you apply it. It ends by itself; you're never charged.",
  "Qwen is built into Teamski, no key needed. It can be slower at busy times; a free Groq or Gemini key gives you faster, bigger models on your own free limit.",
];


export default function HackOdishaPage() {
  return (
    <main style={SITE_THEME} className="relative isolate min-h-screen shrink-0 overflow-x-clip text-[#ededed]">
      <Backdrop />

      <section className="relative isolate flex min-h-[max(560px,86svh)] flex-col overflow-hidden">
        <SiteHeader />

        <div className={`${CONTAINER} relative flex flex-1 flex-col justify-center pt-10 pb-20`}>
          <p style={at(0)} className={`t-text-reveal ${EYEBROW}`}>
            For HackOdisha 6.0 participants
          </p>

          <h1 style={at(1)} className={`t-text-reveal mt-5 max-w-[820px] ${H1}`}>
            6 months of Teamski Pro,{" "}
            <span className="text-white/60">free for your team.</span>
          </h1>

          <p style={at(2)} className="t-text-reveal mt-6 max-w-[560px] text-[16px] leading-[1.6] text-white/60">
            Your whole team works with the same AI agent in every channel: it
            remembers your project, and researches, plans and writes while you
            build. With Qwen 3.8 27B inside Teamski.
          </p>

          <div style={at(3)} className="t-text-reveal mt-8 inline-flex w-fit items-center gap-3 rounded-xl border border-white/15 bg-black/60 px-5 py-3">
            <span className="text-[13px] text-white/55">
              Your code is in HackOdisha&apos;s participant email and Discord.
            </span>
          </div>

          <div style={at(4)} className="t-text-reveal mt-8 flex flex-wrap gap-3">
            <Link href="/login?mode=signup" className={PRIMARY}>
              Create your team&apos;s project
            </Link>

            <Link href="#setup" className={SECONDARY}>
              How to set up
            </Link>
          </div>
        </div>
      </section>

      <section id="setup" className="scroll-mt-6 lp-section">
        <div className={`${CONTAINER} py-20 sm:py-28`}>
          <Reveal>
            <h2 className={`t-reveal-item ${H2}`}>
              Set up{" "}
              <span className="text-white/60">in five minutes.</span>
            </h2>
          </Reveal>

          <Reveal clear className="mt-14 grid gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => (
              <div key={step.title} style={at(index)} className="t-reveal-card lp-card bg-black p-6">
                <span className="text-[34px] leading-none font-light tracking-[-0.03em] text-white/25 tabular-nums">
                  0{index + 1}
                </span>

                <h3 className="mt-6 text-[16px] font-[450]">{step.title}</h3>

                <p className="mt-2 text-[14.5px] leading-[1.6] text-white/55">{step.body}</p>
              </div>
            ))}
          </Reveal>
        </div>
      </section>

      <section className="lp-section">
        <Reveal className={`${CONTAINER} py-20 sm:py-28`}>
          <h2 className={`t-reveal-item ${H2}`}>
            The fine print,{" "}
            <span className="text-white/60">in plain words.</span>
          </h2>

          <ul className="mt-8 max-w-[680px] space-y-4">
            {RULES.map((line, index) => (
              <li key={line} style={at(index + 1)} className="t-reveal-item flex gap-3 text-[14.5px] leading-[1.6] text-white/60">
                <span aria-hidden="true" className="shrink-0 text-[var(--accent)]">
                  ✓
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ul>

          <p style={at(RULES.length + 1)} className="t-reveal-item mt-10 text-[14.5px] text-white/55">
            How to use Teamski during the event:{" "}
            <Link href="/hackathons" className="text-[#ededed] underline decoration-white/30 underline-offset-4">
              the hackathon guide
            </Link>
            .
          </p>
        </Reveal>
      </section>

      <SiteFooter />
    </main>
  );
}
