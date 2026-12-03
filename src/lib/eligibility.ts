import type {Restaurant} from './contracts';
import {hasAsianDishEvidence} from './food-taxonomy';
import {selfDescribed} from './self-described';
const eastAsian=['chinese','taiwanese','japanese','korean','mongolian','tibetan','cantonese','sichuan','szechuan','hunan','shaanxi','shanghainese','hong kong','uyghur','vietnamese','thai','southeast asian','asian fusion','asian restaurant','ramen','sushi'];
// Google sometimes returns a gym, a store or an office for a food search ("Waterloo Muay Thai" is a boxing gym).
// When a listing has categories, at least one has to be a place that serves food or drink.
const servesFood=/restaurant|takeaway|takeout|caf[eé]|coffee|\btea\b|bakery|dessert|ice cream|food|\bbar\b|pub|deli|diner|bistro|grill|eatery|kitchen|buffet|noodle|sushi|ramen|barbecue|caterer|catering|snack|juice|\bshop\b/i;
// Chinese, Japanese or Korean script in a place's own name ("港麗", "好来冰室") marks an East Asian place even when
// Google gives it no cuisine. This reads the restaurant's name, never anyone's ethnicity.
const eastAsianScript=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export function isEastAsianRestaurant(restaurant:Restaurant){
 const listing=[...(restaurant.listingCategories||[]),...selfDescribed(restaurant.id)];
 if(listing.length&&!listing.some(category=>servesFood.test(category)))return false;
 const tags=[...restaurant.cuisines,...listing,...(restaurant.features?.cuisines||[])].map(c=>c.toLowerCase());
 return tags.some(tag=>eastAsian.some(cuisine=>tag.includes(cuisine)))||eastAsianScript.test(restaurant.name)||hasAsianDishEvidence(restaurant);
}
export function isAsianFusionRestaurant(restaurant:Restaurant){
 return restaurant.features?.fusion===true||isEastAsianRestaurant(restaurant)&&restaurant.cuisines.some(tag=>/fusion/i.test(tag));
}
