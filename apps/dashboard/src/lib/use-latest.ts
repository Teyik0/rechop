import type { AnyFormApi } from "@rechop/ui/components/form";
import { useSelector } from "@rechop/ui/components/form";
import { useEffect, useEffectEvent } from "react";

export function useLatest<Saved extends { version: number }>(
  form: AnyFormApi,
  saved: Saved | undefined,
  loaded: Saved | undefined,
  show: (loaded: Saved) => void,
) {
  const untouched = useSelector(
    form.store,
    ({ isDefaultValue }) => isDefaultValue,
  );
  const outdated =
    saved !== undefined &&
    loaded !== undefined &&
    loaded.version > saved.version;
  const showLoaded = useEffectEvent(() => {
    if (loaded) {
      show(loaded);
    }
  });
  useEffect(() => {
    if (untouched && outdated) {
      showLoaded();
    }
  }, [untouched, outdated]);
}
