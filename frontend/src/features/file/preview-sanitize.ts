import DOMPurify from "dompurify";

const externalSafeHrefPattern = /^(https?:|mailto:)/i;

export function sanitizePreviewHtml(rawHtml: string): string {
  if (!rawHtml) return "";

  const fragment = DOMPurify.sanitize(rawHtml, {
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
  });

  fragment.querySelectorAll("a").forEach((anchor) => {
    const rawHref = anchor.getAttribute("href")?.trim() ?? "";
    if (!rawHref) {
      anchor.removeAttribute("href");
      anchor.removeAttribute("target");
      anchor.removeAttribute("rel");
      return;
    }

    if (externalSafeHrefPattern.test(rawHref)) {
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noopener noreferrer");
      return;
    }

    if (rawHref.startsWith("#") && rawHref.length > 1) {
      anchor.removeAttribute("target");
      anchor.removeAttribute("rel");
      return;
    }

    anchor.removeAttribute("href");
    anchor.removeAttribute("target");
    anchor.removeAttribute("rel");
  });

  fragment.querySelectorAll("img").forEach((img) => {
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
  });

  const container = document.createElement("div");
  container.appendChild(fragment);

  return DOMPurify.sanitize(container.innerHTML, {
    ADD_ATTR: ["decoding", "loading", "rel", "target"],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    USE_PROFILES: { html: true },
  });
}
