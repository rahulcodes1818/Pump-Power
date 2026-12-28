import { useEffect, useState } from "react";
import { Download, Smartphone, Monitor, Apple, Info, CircleCheck } from "lucide-react";
import { NozzleLogo, PumpPowerWordmark } from "./Brand";
import { AutoUpdateSettings } from "./UpdateCheck";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const STEPS: { id: string; icon: typeof Smartphone; titleEn: string; titleHi: string; en: string[]; hi: string[] }[] = [
  {
    id: "android", icon: Smartphone, titleEn: "Android phone / tablet", titleHi: "Android phone / tablet",
    en: [
      "Open Pump Power in Chrome (or Edge) on the phone.",
      "Tap the ⋮ menu (top right) → “Add to Home screen” / “Install app”.",
      "Tap Install / Add. Pump Power icon appears on the home screen.",
      "Open it from the icon — it runs full-screen like an app, same login and data.",
    ],
    hi: [
      "Phone me Chrome (ya Edge) me Pump Power kholo.",
      "Upar right ⋮ menu → “Add to Home screen” / “Install app” dabao.",
      "Install / Add dabao. Pump Power ka icon home screen par aa jayega.",
      "Icon se kholo — full-screen app jaisa chalega, wahi login aur wahi data.",
    ],
  },
  {
    id: "ios", icon: Apple, titleEn: "iPhone / iPad (Safari)", titleHi: "iPhone / iPad (Safari)",
    en: [
      "Open Pump Power in Safari (Chrome on iPhone cannot install).",
      "Tap the Share button (square with arrow) at the bottom.",
      "Scroll and tap “Add to Home Screen”.",
      "Tap Add. Open Pump Power from the new home-screen icon.",
    ],
    hi: [
      "Pump Power ko Safari me kholo (iPhone par Chrome se install nahi hota).",
      "Neeche Share button (chaukor + teer) dabao.",
      "Scroll karke “Add to Home Screen” dabao.",
      "Add dabao. Naye home-screen icon se Pump Power kholo.",
    ],
  },
  {
    id: "windows", icon: Monitor, titleEn: "Windows computer (Edge / Chrome)", titleHi: "Windows computer (Edge / Chrome)",
    en: [
      "Open Pump Power in Microsoft Edge or Chrome.",
      "Edge: ⋯ menu → Apps → “Install this site as an app”. Chrome: ⋮ menu → “Install Pump Power…” / “Save and share → Install page as app”.",
      "Click Install. Pump Power gets its own window, taskbar icon and Start-menu entry.",
      "Pin it to the taskbar for one-click opening at the counter.",
    ],
    hi: [
      "Microsoft Edge ya Chrome me Pump Power kholo.",
      "Edge: ⋯ menu → Apps → “Install this site as an app”. Chrome: ⋮ menu → “Install Pump Power…” / “Save and share → Install page as app”.",
      "Install dabao. Pump Power ki alag window, taskbar icon aur Start-menu entry ban jayegi.",
      "Counter par ek-click ke liye taskbar par pin kar do.",
    ],
  },
  {
    id: "mac", icon: Apple, titleEn: "Mac (Safari / Chrome)", titleHi: "Mac (Safari / Chrome)",
    en: [
      "Safari: open Pump Power → File menu → “Add to Dock”.",
      "Chrome: ⋮ menu → “Install Pump Power…” / “Save and share → Install page as app”.",
      "Pump Power appears in the Dock / Launchpad and opens in its own window.",
    ],
    hi: [
      "Safari: Pump Power kholo → File menu → “Add to Dock”.",
      "Chrome: ⋮ menu → “Install Pump Power…” / “Save and share → Install page as app”.",
      "Pump Power Dock / Launchpad me aa jayega aur alag window me khulega.",
    ],
  },
];

function detectPlatform(): string {
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/android/.test(ua)) return "android";
  if (/macintosh|mac os/.test(ua)) return "mac";
  if (/windows/.test(ua)) return "windows";
  return "android";
}

export function InstallPanel(props: { lang: string; pumpName: string; flash: (m: string) => void }) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [platform, setPlatform] = useState(detectPlatform);
  const hi = props.lang === "hi";

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) setInstalled(true);
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallEvent(e as BeforeInstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setInstallEvent(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const doInstall = async () => {
    if (!installEvent) {
      props.flash(hi
        ? "Is browser me direct Install button available nahi hai — neeche diye steps follow karo (Add to Home Screen)."
        : "Direct install prompt is not available in this browser — follow the Add to Home Screen steps below.");
      document.getElementById("install-steps")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") { setInstalled(true); props.flash("Pump Power installed ✓"); }
    setInstallEvent(null);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-2xl bg-[var(--navy)] p-3 text-white"><Download size={24} /></span>
        <div className="min-w-[220px] flex-1">
          <h1 className="font-cond text-[26px] font-bold leading-tight sm:text-3xl">
            {hi ? <><PumpPowerWordmark className="text-[30px] sm:text-[34px]" /> Install Karo</> : <>Install <PumpPowerWordmark className="text-[30px] sm:text-[34px]" /></>}
          </h1>
          <p className="text-sm text-[var(--dim)]">
            {hi ? "Phone/computer ki home screen par app icon — Play Store / App Store ki zaroorat nahi"
              : "App icon on phone/computer home screen — no Play Store / App Store needed"}
          </p>
        </div>
      </div>

      <section className="mt-3 rounded-2xl bg-[var(--surface)] p-5 text-center shadow-sm">
        <NozzleLogo size={84} className="mx-auto" />
        <p className="mt-1"><PumpPowerWordmark className="text-[34px]" /></p>
        <p className="text-sm text-[var(--dim)]">{props.pumpName}</p>
        {installed ? (
          <p className="mt-4 flex items-center justify-center gap-2 font-bold text-green-700">
            <CircleCheck size={19} /> {hi ? "Ye device par Pump Power installed mode me chal raha hai ✓" : "Pump Power is running in installed mode on this device ✓"}
          </p>
        ) : (
          <button onClick={doInstall} className="mt-4 rounded-full bg-orange-500 px-7 py-3 text-base font-bold text-white">
            <Download size={17} className="mr-1.5 inline" />{hi ? "Install App / Home Screen par Add Karo" : "Install App / Add to Home Screen"}
          </button>
        )}
        <p className="mx-auto mt-3 flex max-w-xl items-start justify-center gap-1.5 text-left text-sm text-[var(--dim)]">
          <Info size={16} className="mt-0.5 shrink-0" />
          <span>
            {hi
              ? "Sach baat: ye installable shortcut / PWA-style install hai — native APK/IPA download nahi hai, aur koi fake download link nahi diya gaya hai. Install ke baad wahi Pump Power, wahi login, wahi data full-screen khulta hai. Internet band ho to entry offline queue me save hoti hai aur internet aate hi sync ho jati hai."
              : "Honest label: this is an installable shortcut / PWA-style install — not a native APK/IPA download, and no fake download link is given. After installing, the same Pump Power, same login and same data open full-screen. Offline entries queue on the device and sync when internet returns."}
          </span>
        </p>
      </section>

      <section id="install-steps" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h2 className="font-bold">{hi ? "Device ke hisaab se steps" : "Steps for your device"}</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {STEPS.map((s) => {
            const Icon = s.icon;
            return (
              <button key={s.id} onClick={() => setPlatform(s.id)} aria-pressed={platform === s.id}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold ${platform === s.id ? "bg-orange-500 text-white" : "bg-[var(--surface2)]"}`}>
                <Icon size={15} />{hi ? s.titleHi : s.titleEn}
              </button>
            );
          })}
        </div>
        {STEPS.filter((s) => s.id === platform).map((s) => (
          <ol key={s.id} className="mt-3 list-decimal space-y-2 pl-5">
            {(hi ? s.hi : s.en).map((step) => <li key={step} className="font-medium">{step}</li>)}
          </ol>
        ))}
        <p className="mt-3 text-sm text-[var(--dim)]">
          {hi
            ? "Tip: counter computer par Windows install + taskbar pin sabse best hai. Staff ke phone par Android/iOS home-screen icon laga do — har koi apne login se kholega, data ek hi rahega."
            : "Tip: on the counter computer, Windows install + taskbar pin works best. Put the home-screen icon on staff phones — everyone opens with their own login, data stays one and the same."}
        </p>
      </section>

      <section aria-label="Auto-update" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h2 className="font-bold">{hi ? "Auto-update — naya version khud install hoga" : "Auto-update — new versions install themselves"}</h2>
        <div className="mt-2"><AutoUpdateSettings /></div>
      </section>

      <section aria-label="Native desktop and mobile apps status" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h2 className="font-bold">{hi ? "Native Desktop & Mobile Apps — sahi status" : "Native Desktop & Mobile Apps — honest status"}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {hi
            ? "Native branch (Tauri 2): wahi 60 module, local SQLite offline database, native file/print/notification, offline queue + sync. Windows, macOS aur Android package GitHub Actions me ban chuke hain; iOS ke liye Apple Developer signing abhi baki hai. Naya version aane par auto-update khud check karke install karega (Android/iOS par system confirm mangega)."
            : "Native branch (Tauri 2): same 60 modules, local SQLite offline database, native file/print/notifications, offline queue + sync. Windows, macOS and Android packages now compile in GitHub Actions; iOS still needs Apple Developer signing. When a new version is released, auto-update checks and installs it (Android/iOS ask you to confirm)."}
        </p>
        <ul className="mt-3 space-y-2 text-sm">
          {[
            ["Windows — MSI / EXE installer", hi ? "GitHub Actions me ban gaya · auto-update ready" : "Built in GitHub Actions · auto-update ready"],
            ["macOS — APP / DMG", hi ? "GitHub Actions me ban gaya · auto-update ready" : "Built in GitHub Actions · auto-update ready"],
            ["Android — APK / AAB", hi ? "GitHub Actions me ban gaya · install par Android confirm mangega" : "Built in GitHub Actions · Android asks to confirm installs"],
            ["iOS — App / IPA", hi ? "Source + build pipeline taiyaar · Apple Developer account + certificate ke bina IPA nahi banega" : "Source + build pipeline ready · IPA blocked on Apple Developer account + certificate"],
          ].map(([pkg, status]) => (
            <li key={pkg} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2">
              <span className="font-semibold">{pkg}</span>
              <span className="text-[var(--dim)]">{status}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
