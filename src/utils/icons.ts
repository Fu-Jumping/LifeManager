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

// Export the component map
export const ICON_MAP: Record<string, React.ComponentType<{ size?: number; color?: string; style?: React.CSSProperties }>> = {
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
};

export type IconName = keyof typeof ICON_MAP;
