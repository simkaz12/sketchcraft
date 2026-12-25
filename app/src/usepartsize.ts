import { useEffect, useState } from "react";
import { exec, type Scene } from "./engine";
import type { Size } from "./partsize";

export function usePartSize(scene: Scene, id: number | null): Size | null {
  const [got, setGot] = useState<{ id: number; size: Size | null } | null>(null);
  useEffect(() => {
    if (id == null) return;
    let live = true;
    void exec({ cmd: "options", id }).then((r) => {
      if (live) setGot({ id, size: r.ok ? ((r.size as Size | null) ?? null) : null });
    });
    return () => {
      live = false;
    };
  }, [scene, id]);
  return id != null && got?.id === id ? got.size : null;
}
