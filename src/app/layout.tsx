import { Poppins } from "next/font/google";
import "@fortawesome/fontawesome-free/css/all.min.css";
import "./globals.css";
import Footer from "@/components/layout/Footer";
import { seed } from "@/lib/seed";
import { logError } from "@/lib/logging";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-poppins",
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  try {
    await seed();
  } catch (error: unknown) {
    logError("seed.bootstrap_failed", error);
    throw error;
  }

  return (
    <html
      lang="en"
      className={`${poppins.variable} h-full antialiased scroll-smooth`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Footer />
      </body>
    </html>
  );
}
