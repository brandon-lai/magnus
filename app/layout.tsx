import type { Metadata, Viewport } from "next"
import { Archivo } from "next/font/google"

import "./globals.css"
import { ServiceWorker } from "@/components/service-worker"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { hex } from "@/lib/design"
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site"

// One family; width does the work a second face would (DESIGN.md, Typography).
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${SITE_NAME}: golf where your hands are the skill`, template: `%s – ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, url: "/" },
  twitter: { card: "summary_large_image" },
}

export const viewport: Viewport = {
  themeColor: hex.background,
  colorScheme: "dark",
  viewportFit: "cover",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" className={`${archivo.variable} antialiased`}>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster />
        <ServiceWorker />
      </body>
    </html>
  )
}
