import type { Metadata } from "next";

import { Providers } from "@/providers";
import "./globals.css";
import "./dark-theme.css";
import { themeBootstrap } from "@/lib/theme";

export const metadata: Metadata = {
  title: "Dana Motors Limited | Car Service Platform",
  description:
    "Book car service, track repairs, approve estimates, and get pickup updates through the Dana Motors Limited platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning data-scroll-behavior="smooth">
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
