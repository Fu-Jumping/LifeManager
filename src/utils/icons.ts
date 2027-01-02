import React from 'react';
import { 
  FaBowlFood, FaBurger, FaPizzaSlice, FaHotdog, FaAppleWhole, FaCarrot, FaLeaf, 
  FaBreadSlice, FaEgg, FaFish, FaBacon, FaIceCream, FaCookie, FaCandyCane,
  FaMugHot, FaWineGlass, FaBeerMugEmpty, FaBottleWater, FaUtensils, FaBowlRice,
  FaDrumstickBite, FaShrimp, FaLemon, FaPepperHot, FaCheese, FaStroopwafel
} from 'react-icons/fa6';
import { 
  LuCoffee, LuMilk, LuSandwich, LuSoup, LuCakeSlice, LuCherry, LuBanana, 
  LuGrape, LuCroissant, LuDonut, LuMartini, LuUtensilsCrossed, LuBeef,
  LuWheat, LuCandy, LuCookie, LuGlassWater, LuBeer, LuWine, LuCitrus,
  LuDrumstick
} from 'react-icons/lu';
import { 
  MdLocalDrink, MdLocalBar, MdLocalCafe, MdLocalDining, MdLocalPizza, 
  MdRamenDining, MdIcecream, MdLunchDining, MdRestaurant, MdFastfood,
  MdTapas, MdKebabDining, MdBakeryDining, MdLiquor
} from 'react-icons/md';

type DietIconComponent = React.ComponentType<{ size?: number; color?: string; style?: React.CSSProperties }>;

// Export the component map with a null prototype to prevent prototype-key crashes (e.g. toString/constructor)
const RAW_ICON_MAP = {
  // Staples (主食)
  FaBowlRice, FaBreadSlice, LuCroissant, MdRamenDining, FaPizzaSlice, FaBurger, 
  LuSandwich, FaHotdog, LuWheat, FaBowlFood, MdLocalPizza, MdFastfood, MdBakeryDining,

  // Meat/Proteins (肉蛋)
  LuBeef, FaFish, FaEgg, FaBacon, FaDrumstickBite, FaShrimp, LuDrumstick, MdKebabDining,

  // Veg/Fruits (蔬果)
  FaCarrot, FaLeaf, FaAppleWhole, LuBanana, LuGrape, LuCherry, FaLemon, FaPepperHot, LuCitrus,

  // Drinks (饮品)
  FaMugHot, LuCoffee, MdLocalCafe, LuMilk, FaBottleWater, MdLocalDrink, 
  FaBeerMugEmpty, FaWineGlass, LuMartini, MdLocalBar, LuGlassWater, LuBeer, LuWine, MdLiquor,

  // Snacks/Desserts (零食/甜点)
  FaCookie, LuDonut, LuCakeSlice, FaIceCream, MdIcecream, FaCandyCane, 
  LuCandy, LuCookie, FaCheese, FaStroopwafel, MdTapas,

  // Others (其他)
  FaUtensils, LuUtensilsCrossed, LuSoup, MdLocalDining, MdLunchDining, MdRestaurant
} satisfies Record<string, DietIconComponent>;

export const ICON_MAP: Record<string, DietIconComponent> = Object.assign(
  Object.create(null) as Record<string, DietIconComponent>,
  RAW_ICON_MAP,
);

export type IconName = keyof typeof RAW_ICON_MAP;

export const getDietIcon = (iconName?: string | null): DietIconComponent | undefined => {
  if (typeof iconName !== 'string' || !iconName) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(RAW_ICON_MAP, iconName)
    ? RAW_ICON_MAP[iconName as IconName]
    : undefined;
};
