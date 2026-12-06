import { describe, expect, it } from "vitest";
import { sanitizePreviewHtml } from "./preview-sanitize";

describe("sanitizePreviewHtml", () => {
  it("strips scripts, event handlers, data-*, and aria-* attributes to prevent XSS and host CSS spoofing", () => {
    const dirty = `
      <div data-theme="dark" data-selected="true" aria-label="spoof" onclick="alert(1)">
        <h1>Release Notes</h1>
        <script>window.__xss = true;</script>
        <img src="blob:https://example.test/image-1" onerror="alert(2)" data-motion-row="true" />
      </div>
    `;
    const clean = sanitizePreviewHtml(dirty);

    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("data-theme");
    expect(clean).not.toContain("data-selected");
    expect(clean).not.toContain("data-motion-row");
    expect(clean).not.toContain("aria-label");
    expect(clean).toContain("<h1>Release Notes</h1>");
    expect(clean).toContain('loading="lazy"');
    expect(clean).toContain('decoding="async"');
  });

  it("hardens external links with target=_blank and rel=noopener noreferrer while neutralizing relative SPA links", () => {
    const dirty = `
      <p>
        <a href="https://example.com/docs">Docs</a>
        <a href="mailto:team@example.com">Email</a>
        <a href="#section-2" target="_blank">Jump</a>
        <a href="/admin/system">Internal Route</a>
        <a href="javascript:alert(1)">Evil</a>
      </p>
    `;
    const clean = sanitizePreviewHtml(dirty);
    const wrapper = document.createElement("div");
    wrapper.innerHTML = clean;
    const links = wrapper.querySelectorAll("a");

    expect(links[0]).toHaveAttribute("href", "https://example.com/docs");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");

    expect(links[1]).toHaveAttribute("href", "mailto:team@example.com");
    expect(links[1]).toHaveAttribute("target", "_blank");
    expect(links[1]).toHaveAttribute("rel", "noopener noreferrer");

    expect(links[2]).toHaveAttribute("href", "#section-2");
    expect(links[2]).not.toHaveAttribute("target");

    expect(links[3]).not.toHaveAttribute("href");
    expect(links[4]).not.toHaveAttribute("href");
  });
});
