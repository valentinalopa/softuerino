import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/theme";

// Clash Grotesk solo per titoli e numeri grandi; il testo è in Geist, più
// leggibile nelle misure piccole (tabelle, campi, menu).
const geist = localFont({
  src: [
    { path: "./fonts/Geist-Latin.woff2", weight: "100 900" },
    { path: "./fonts/Geist-LatinExt.woff2", weight: "100 900" },
  ],
  variable: "--font-geist",
  display: "swap",
});

const clashGrotesk = localFont({
  src: "./fonts/ClashGrotesk-Variable.woff2",
  weight: "200 700",
  variable: "--font-clash",
  display: "swap",
});

export const metadata: Metadata = {
  // Ogni pagina dà il suo titolo ("Task · Softuerino"): con più schede
  // aperte si distinguono.
  title: { default: "Softuerino | Gestionale team", template: "%s · Softuerino" },
  description:
    "Gestionale per team: ferie, permessi, malattia, presenze, calendario e ore",
  // Raggiungibile anche da internet: niente indicizzazione nei motori di ricerca.
  robots: { index: false, follow: false },
  // Aggiungi alla schermata Home su iPhone: apertura a schermo intero.
  appleWebApp: { capable: true, title: "Softuerino", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="it"
      className={`${geist.variable} ${clashGrotesk.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Applica il tema salvato prima del primo paint (niente flash).
            Script inline nel <head> del root layout, come nella guida
            "preventing-flash-before-hydration" di Next: <Script
            beforeInteractive> dentro il body fa scattare l'errore React
            "Encountered a script tag while rendering React component". La
            CSP ammette gli script inline ('unsafe-inline', next.config.ts). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
      </body>
    </html>
  );
}
