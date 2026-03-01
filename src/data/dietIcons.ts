export interface DietIcon {
  id: string;
  name: string; // English/System name
  label: string; // Chinese display name
}

export interface DietIconCategory {
  id: string;
  name: string;
  icons: DietIcon[];
}

export const DIET_ICON_CATEGORIES: DietIconCategory[] = [
  {
    id: 'staples',
    name: '主食类',
    icons: [
      { id: 'FaBowlRice', name: 'Rice', label: '米饭/杂粮饭' },
      { id: 'MdRamenDining', name: 'Noodles', label: '面条/意面' },
      { id: 'FaBreadSlice', name: 'Bread', label: '烘焙/面包' },
      { id: 'LuWheat', name: 'Wheat', label: '谷物/燕麦' },
    ]
  },
  {
    id: 'proteins',
    name: '蛋白质/肉类',
    icons: [
      { id: 'LuBeef', name: 'RedMeat', label: '红肉 (猪/牛/羊)' },
      { id: 'FaDrumstickBite', name: 'Poultry', label: '禽肉 (鸡/鸭)' },
      { id: 'FaFish', name: 'Seafood', label: '海鲜/水产' },
      { id: 'FaEgg', name: 'EggDairy', label: '蛋/奶制品' },
      { id: 'FaBacon', name: 'ProcessedMeat', label: '加工肉类' },
    ]
  },
  {
    id: 'produce',
    name: '果蔬与调味',
    icons: [
      { id: 'FaLeaf', name: 'Vegetable', label: '蔬菜/根茎' },
      { id: 'FaAppleWhole', name: 'Fruit', label: '水果' },
      { id: 'FaPepperHot', name: 'Seasoning', label: '调味/重口味' },
    ]
  },
  {
    id: 'composite',
    name: '复合餐食/快餐',
    icons: [
      { id: 'FaBurger', name: 'BurgerSandwich', label: '汉堡/三明治' },
      { id: 'FaPizzaSlice', name: 'Pizza', label: '披萨' },
      { id: 'MdKebabDining', name: 'BBQFried', label: '烧烤/煎炸' },
      { id: 'LuSoup', name: 'SoupStew', label: '汤/炖菜' },
      { id: 'LuUtensilsCrossed', name: 'Meal', label: '综合正餐/中餐' },
      { id: 'MdFastfood', name: 'Takeout', label: '外卖/套餐' },
    ]
  },
  {
    id: 'drinks',
    name: '饮品',
    icons: [
      { id: 'FaBottleWater', name: 'Water', label: '饮用水' },
      { id: 'LuCoffee', name: 'CoffeeTea', label: '咖啡/茶' },
      { id: 'LuMilk', name: 'DairyDrink', label: '奶制品/乳饮' },
      { id: 'MdLocalDrink', name: 'SoftDrink', label: '冷饮/软饮' },
      { id: 'FaBeerMugEmpty', name: 'Beer', label: '啤酒' },
      { id: 'FaWineGlass', name: 'Wine', label: '葡萄酒' },
      { id: 'LuMartini', name: 'LiquorCocktail', label: '烈酒/鸡尾酒' },
    ]
  },
  {
    id: 'snacks',
    name: '零食与甜点',
    icons: [
      { id: 'LuCakeSlice', name: 'Dessert', label: '甜点/蛋糕' },
      { id: 'FaCookie', name: 'SnackCookie', label: '零食/饼干' },
      { id: 'LuCandy', name: 'CandyChoco', label: '糖果/巧克力' },
      { id: 'FaIceCream', name: 'FrozenDessert', label: '冷冻甜点' },
      { id: 'FaCheese', name: 'CheeseFat', label: '奶酪/油脂' },
      { id: 'MdTapas', name: 'AfternoonTea', label: '下午茶/零食' },
    ]
  }
];
