import { afterEach, describe, expect, it } from "vitest";
import { syncSiteFavicon } from "./sync-site-favicon";

describe("syncSiteFavicon", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.title = "";
  });

  it("sets default ICEDR PNG and SVG favicons when no custom logo is configured", () => {
    document.head.innerHTML = `
      <link rel="icon" type="image/png" href="/old.png" />
      <link rel="icon" type="image/svg+xml" href="/old.svg" />
    `;
    syncSiteFavicon({ authLogoDataUrl: null, siteName: "ICEDR Cloud" });

    const icons = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'),
    );
    expect(icons[0]?.getAttribute("href")).toBe("/favicon.png");
    expect(icons[1]?.getAttribute("href")).toBe("/favicon.svg");
    expect(document.title).toBe("ICEDR Cloud");
  });

  it("updates all icon links and apple-touch-icon when a custom site logo is configured", () => {
    const customSvg = "data:image/svg+xml;base64,PHN2Zy8+";
    syncSiteFavicon({ authLogoDataUrl: customSvg, siteName: "Team Drive" });

    const icon = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const apple = document.head.querySelector<HTMLLinkElement>(
      'link[rel="apple-touch-icon"]',
    );
    expect(icon?.getAttribute("href")).toBe(customSvg);
    expect(icon?.getAttribute("type")).toBe("image/svg+xml");
    expect(apple?.getAttribute("href")).toBe(customSvg);
    expect(document.title).toBe("Team Drive");
  });
});
