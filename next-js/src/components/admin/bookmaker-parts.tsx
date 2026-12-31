"use client";

import { useEffect, useState } from "react";
import styled from "styled-components";
import { BookmakerLogo } from "@/components/slips/slip-bookmaker-codes";
import { BookingFlag, CountryLabel } from "@/components/ui/country-label";
import { Inline } from "@/components/ui/layout";
import { bookmakerLogoMaxBytes, bookmakerLogoMaxSide, type BookmakerOption } from "@/domain/bookmaker-codes";
import { CheckField } from "./admin-form";
import { DirectoryCheckbox } from "./user-styles";

const Status = styled.span<{ $active: boolean }>`
  display: inline-flex; align-items: center; flex: none; gap: var(--gh-spacing-1);
  padding: var(--gh-spacing-0_5) var(--gh-spacing-1_5); border-radius: ${({theme}) => theme.radius.small};
  font-size: var(--gh-font-caption); font-weight: var(--gh-weight-semibold);
  color: ${({theme,$active}) => $active ? theme.color.accent.emerald.text : theme.color.mutedText};
  background: ${({theme,$active}) => $active ? theme.color.accent.emerald.soft : theme.color.surfaceMuted};
`;
export function BookmakerStatus({ active }: { active: boolean }) {
  return <Status $active={active}>{active ? "Active" : "Inactive"}</Status>;
}

const names = new Intl.DisplayNames(["en"],{ type: "region" });
export function BookmakerTerritory({ item, compact }: { item: BookmakerOption; compact?: boolean }) {
  if (item.global) return <><BookingFlag scope="*" /> Global</>;
  if (!item.countries?.length) return item.manageBetCodesKey ? "Catalog scope unavailable" : item.shortName ?? "—";
  return <>{item.countries.map((code,index) => {
    const name = /^[A-Z]{2}$/u.test(code) ? names.of(code) ?? code : code;
    return <span key={code}>{index ? ", " : ""}{compact ? <CountryLabel country={name} /> : name}</span>;
  })}</>;
}
export const BookmakerSection = styled.section`
  display: grid; grid-template-columns: minmax(0,1fr); gap: var(--gh-spacing-3);
  padding: var(--gh-spacing-3); min-inline-size: 0; overflow-wrap: anywhere;
  background: ${({theme}) => theme.color.surface};
  border: var(--gh-stroke-thin) solid ${({theme}) => theme.color.border};
  > header, [data-country-control] { display: flex; gap: var(--gh-spacing-2); align-items: center; }
  h2, h3 { margin: 0; font-size: var(--gh-font-emphasis); }
  h2 { min-inline-size: 0; flex: 1; }
  [data-country-control] [data-control-field] { flex: 1; min-inline-size: 0; }
  [data-control-field] { inline-size: 100%; }
  dd { min-inline-size: 0; white-space: normal; }
`;
export const BookmakerForm = styled.form`
  min-inline-size: 0;
  && [data-control-field] { inline-size: 100%; align-self: stretch; }
  label { align-items: center; }
`;
export const Consequence = styled.div`
  display: grid; gap: var(--gh-spacing-1); padding: var(--gh-spacing-2_5); overflow-wrap: anywhere;
  background: ${({theme}) => theme.color.accent.amber.soft};
  color: ${({theme}) => theme.color.accent.amber.text};
`;
const Picker = styled.label`
  display: grid; gap: var(--gh-spacing-1_5); min-inline-size: 0;
  > span { display: flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0; }
  input { min-inline-size: 0; max-inline-size: 100%; flex: 1; font: inherit; color: inherit; }
  input::file-selector-button {
    color: ${({theme}) => theme.color.link}; background: ${({theme}) => theme.color.accent.blue.soft};
    border: 0; padding-inline: var(--gh-spacing-2); min-block-size: var(--form-control-height);
    font: inherit; cursor: pointer;
  }
`;

function validLogoFile(file: File) {
  return file.size > 0 && file.size <= bookmakerLogoMaxBytes && ["image/png", "image/jpeg"].includes(file.type);
}

export function LogoPicker({ item }: { item: (BookmakerOption & { active: boolean }) | null }) {
  const [file,setFile] = useState<File>();
  const [preview,setPreview] = useState<{ file: File; url?: string }>();
  useEffect(() => {
    if (!file || !validLogoFile(file)) return;
    const url = URL.createObjectURL(file), image = new Image();
    image.onload = () => setPreview({ file, ...(Math.max(image.naturalWidth,image.naturalHeight) <= bookmakerLogoMaxSide && { url }) });
    image.onerror = () => setPreview({ file });
    image.src = url;
    return () => { image.onload = image.onerror = null; URL.revokeObjectURL(url); };
  },[file]);
  const url = file && preview?.file === file && preview.url;
  const invalid = file && (!validLogoFile(file) ||
    preview?.file === file && !url);
  return <>
    <Picker>Official logo
      <span>
        {item && <BookmakerLogo bookmaker={item} />}
        {url && !invalid && <BookmakerLogo bookmaker={{ name: "Replacement", logoUrl: url }} />}
        <input type="file" name="image" accept="image/png,image/jpeg" aria-label="Choose official logo"
          onChange={e => setFile(e.currentTarget.files?.[0])} />
      </span>
    </Picker>
    {invalid && <small role="alert">Choose a PNG or JPEG up to 2 MB and 2048 pixels per side.</small>}
    <Inline>
      {item?.logoUrl && <CheckField><DirectoryCheckbox type="checkbox" name="clearLogo" />Remove current logo</CheckField>}
      <CheckField><DirectoryCheckbox type="checkbox" name="active" defaultChecked={!item || item.active} />Active</CheckField>
    </Inline>
  </>;
}
