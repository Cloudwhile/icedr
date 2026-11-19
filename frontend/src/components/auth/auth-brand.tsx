import { AppImage } from "@/components/ui/app-image";

export function AuthBrand({
  brandLogo,
  siteName,
}: {
  brandLogo: string;
  siteName: string;
}) {
  const hasCustomLogo = Boolean(brandLogo && brandLogo !== "/logo.png");
  return (
    <div className="icedr-auth-brand">
      <span
        className="icedr-auth-brand-mark"
        data-custom-logo={hasCustomLogo ? "true" : undefined}
      >
        <AppImage src={brandLogo} alt="" />
      </span>
      <strong>{siteName}</strong>
    </div>
  );
}
