import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from '@docusaurus/router';
import Desktop from '@theme-original/DocItem/TOC/Desktop';

/** The Carbon ad of lesscss.org, above a page's table of contents. */
function CarbonAd(): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const parent = box.current;
    if (!parent) {
      return;
    }
    parent.hidden = false;

    // Not laid out: a narrow screen, which has no room for it.
    if (!parent.offsetParent) {
      return;
    }

    // Carbon writes the ad beside the script with this id, once each time it loads.
    const script = document.createElement('script');
    script.id = '_carbonads_js';
    script.async = true;
    script.src = 'https://cdn.carbonads.com/carbon.js?serve=CE7IK5QL&placement=lesscssorg';

    // Blocked: give its space back.
    script.onerror = () => {
      parent.hidden = true;
    };
    parent.append(script);
    return () => {
      script.onerror = null;
      parent.replaceChildren();
    };
  }, [pathname]);
  return <div ref={box} className="carbon" />;
}

export default function DesktopWithAd(): ReactNode {
  return (
    <>
      <CarbonAd />
      <Desktop />
    </>
  );
}
