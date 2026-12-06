"use client";

import { useEffect } from "react";


// A partner page (e.g. /hackodisha) leaves its promo
// code in this browser, so Settings → Plan has it
// filled in when the person gets there. Only the code
// is stored; nothing about the person.

export default function RememberCode({ code }: { code: string }) {
  useEffect(() => {
    try {
      window.localStorage.setItem("teamski.promo", code);
    } catch {
      // Private mode or blocked storage: they type it.
    }
  }, [code]);

  return null;
}
