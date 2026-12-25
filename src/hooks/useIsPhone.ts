import { useEffect, useState } from "react";

const QUERY = "(max-width: 767px)";
/** The phone layout, at the same width where App.tsx puts `is-phone` on the page. */
export function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof matchMedia !== "undefined" && matchMedia(QUERY).matches);
  useEffect(() => {
    const media = matchMedia(QUERY);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return phone;
}
