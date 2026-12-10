import {
  BedDouble, Bus, Croissant, Droplets, Library, Pill, School, ShoppingBasket,
  Stethoscope, TrainFront, Trees, UtensilsCrossed,
} from 'lucide-react';
import { EruvIcon, ShulIcon, type IconType } from '../components/icons';
import type { Cat } from './city';

export type NeedId =
  | 'shul' | 'eruv' | 'mikvah' | 'grocery' | 'food' | 'school' | 'bakery'
  | 'park' | 'pharmacy' | 'bus' | 'train' | 'library' | 'urgent';

export type NeedDef = {
  id: NeedId;
  label: string;
  /** Nouns for counts like "1 shul" and "14 shuls". */
  one: string;
  many: string;
  Icon: IconType;
  /** Area needs are yes/no (inside the eruv), not a walk time. */
  area?: boolean;
  /** Places are guessed from names, so the person should check the list. */
  guessed?: boolean;
  /** Shown as small dots on the map, not full pins, unless highlighted. */
  quiet?: boolean;
  def: number;
};

export const NEEDS: Record<NeedId, NeedDef> = {
  shul: { id: 'shul', one: 'shul', label: 'Shul', many: 'shuls', Icon: ShulIcon, def: 10 },
  eruv: { id: 'eruv', one: '', label: 'Inside the eruv', many: '', Icon: EruvIcon, area: true, def: 0 },
  mikvah: { id: 'mikvah', one: 'mikvah', label: 'Mikvah', many: 'mikvaos', Icon: Droplets, def: 15 },
  grocery: { id: 'grocery', one: 'store', label: 'Kosher grocery', many: 'stores', Icon: ShoppingBasket, guessed: true, def: 15 },
  food: { id: 'food', one: 'place', label: 'Kosher food', many: 'places', Icon: UtensilsCrossed, guessed: true, def: 12 },
  school: { id: 'school', one: 'school', label: 'Day school', many: 'schools', Icon: School, guessed: true, def: 15 },
  bakery: { id: 'bakery', one: 'bakery', label: 'Bakery', many: 'bakeries', Icon: Croissant, guessed: true, def: 12 },
  park: { id: 'park', one: 'park', label: 'Park', many: 'parks', Icon: Trees, quiet: true, def: 10 },
  pharmacy: { id: 'pharmacy', one: 'pharmacy', label: 'Pharmacy', many: 'pharmacies', Icon: Pill, def: 15 },
  bus: { id: 'bus', one: 'stop', label: 'Bus stop', many: 'stops', Icon: Bus, quiet: true, def: 6 },
  train: { id: 'train', one: 'station', label: 'Train', many: 'stations', Icon: TrainFront, def: 15 },
  library: { id: 'library', one: 'library', label: 'Library', many: 'libraries', Icon: Library, def: 15 },
  urgent: { id: 'urgent', one: 'clinic', label: 'Urgent care', many: 'clinics', Icon: Stethoscope, def: 20 },
};

/** Order in the "Add" menu and onboarding. */
export const NEED_ORDER: NeedId[] = [
  'shul', 'eruv', 'grocery', 'school', 'park', 'mikvah', 'food', 'bakery',
  'bus', 'train', 'pharmacy', 'library', 'urgent',
];

export const HOTEL_ICON = BedDouble;

export const CAT_LABEL: Record<Cat, string> = {
  shul: 'Shul', mikvah: 'Mikvah', grocery: 'Grocery', food: 'Restaurant', school: 'School',
  bakery: 'Bakery', park: 'Park', pharmacy: 'Pharmacy', bus: 'Bus stop', train: 'Train station',
  library: 'Library', urgent: 'Urgent care', hotel: 'Place to stay',
};

export type Pace = 'me' | 'kids' | 'elders';
export const PACES: { id: Pace; label: string; speed: number; hint: string }[] = [
  { id: 'me', label: 'Just me', speed: 80, hint: 'About 3 mph' },
  { id: 'kids', label: 'With kids', speed: 55, hint: 'About 2 mph, with a stroller' },
  { id: 'elders', label: 'With grandparents', speed: 45, hint: 'About 1.7 mph' },
];
export const SPEED: Record<Pace, number> = { me: 80, kids: 55, elders: 45 };

export type Mode = 'home' | 'stay';
export type NeedSetting = { id: NeedId; min: number };

export const DEFAULT_NEEDS: Record<Mode, NeedSetting[]> = {
  home: [
    { id: 'shul', min: 10 },
    { id: 'grocery', min: 15 },
    { id: 'school', min: 15 },
    { id: 'park', min: 10 },
  ],
  stay: [
    { id: 'shul', min: 10 },
    { id: 'food', min: 12 },
  ],
};

export const MIN_MINUTES = 2;
export const MAX_MINUTES = 30;
