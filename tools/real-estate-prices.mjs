// real_estate_prices: what homes sell for in a Belgian place, from Statbel's real-estate sales statistics (realestate.mjs).
import { defineTool, checkArgs } from "../lib/tool-contract.mjs";
import { realEstatePrices } from "../realestate.mjs";

const estate=defineTool({
  name:"real_estate_prices",
  title:"Belgian home sales and residential rents",
  description:"What homes sell for in any of the 565 municipalities (2025 boundaries; Dutch, French or pre-merger names and NIS codes work), a province, a region or Belgium, from Statbel's official real-estate sales statistics (deeds of sale, 2010 to the latest full year plus the latest half-year). For houses (all, or terraced/semi-detached with 2-3 facades, or detached with 4+ facades) and apartments: the median price, the 25th and 75th percentile, the number of sales and the change of the median over five years. rank_by 'median_price' ranks municipalities within a province, region or Belgium, leaving out places with too few sales for a comparable median. Starts with key_facts; says when a figure rests on few sales. Prices are nominal sale prices of the homes that happened to be sold, not valuations of a specific home, with market=sale (default). For rents (huurprijzen, loyers) set market=rent. FPS Finance registered residential leases taking effect in 2016–2025: monthly base rent excluding charges, quartiles, lease counts, private vs all landlords, annual trends and rankings. Student rooms may affect the mix. Rent type all (default) includes the dwelling breakdown where published. For house or apartment only, use a municipality and landlord all (separate signature-year workbook, 2017–2025, no counts or private filter).",
  inputSchema:{type:"object",properties:{
    market:{type:"string",enum:["sale","rent"],description:"Default sale. Set rent for FPS Finance monthly residential rents."},
    landlord:{type:"string",enum:["private","all"],description:"Rent only. Default private (natural persons) for combined dwellings. House or apartment requires all."},
    min_leases:{type:"integer",minimum:1,maximum:500,description:"Minimum leases for combined-dwelling rent rankings, default 20."},
    places:{type:"array",items:{type:"string"},maxItems:100,description:"Up to 100 places in one call, e.g. ['Mechelen','Leuven'], ['Limburg','Flanders','Belgium'] or ['44088']. Up to 6 give full detail; more give one table row per place. For every municipality of a province use rank_by, within and limit 100. Default Belgium."},
    type:{type:"string",enum:["all","house","h23","h4","apartment"],description:"Rental default all residential leases. Sale default all (houses and apartments). h23 = terraced or semi-detached houses, h4 = detached houses."},
    year:{type:"integer",description:"Rent year 2016–2025 (by type from 2017). Sale year, 2010 to the latest full year; default the latest."},
    rank_by:{type:"string",enum:["median_price"],description:"Rank municipalities by median price of one type (default houses for sales, combined dwellings for rents) instead of listing places."},
    within:{type:"string",description:"With rank_by: a province, region or 'Belgium' (default)."},
    order:{type:"string",enum:["highest","lowest"],description:"With rank_by; default highest."},
    limit:{type:"integer",minimum:1,maximum:100,description:"With rank_by; default 10. 100 covers every municipality of any province."},
    min_sales:{type:"integer",minimum:1,maximum:500,description:"With rank_by: leave out municipalities with fewer sales than this, default 20."}
  }},
  source:{publisher:"Statbel, the Belgian statistical office",licence:"CC BY 4.0",url:"https://statbel.fgov.be/en/open-data/real-estate-sales-according-nature-property-deed-sale-belgium"},
  hosts:[],   // answers from public/statbel/immo-* (built by scripts/build-statbel-immo.mjs), no upstream request
  maxRequests:0,
  run(client,args={},ctx){
    if(args.market!==undefined){
      const problems=checkArgs(estate.inputSchema,args);
      if(problems.length)return {error:problems.join(". ")};
    }
    return realEstatePrices(client,args,ctx);
  },
  examples:[
    {args:{places:["Mechelen","Leuven"]},note:"What does a house or an apartment cost in Mechelen compared with Leuven?",replay:true},
    {args:{rank_by:"median_price",within:"Limburg",type:"house",limit:5},note:"Where in Limburg are houses most expensive?"},
    {args:{places:["Belgium"],type:"apartment",year:2020},note:"Median apartment price in Belgium in 2020"},
    {args:{market:"rent",places:["Leuven","Gent"],landlord:"private"},note:"Compare registered private rents"}
  ],
  routing:{words:/^(vastgoed\w*|huizenprijs\w*|woningprijs\w*|huisprijs\w*|koopprijs\w*|immobili\w*|immo|estate|maison|maisons|appartement|appartementen|appartements|apartment|apartments|woningprijzen)$/,
    hint:"For what homes sell for in a municipality, province or region, real_estate_prices answers with Statbel's median sale prices."}
});
export default estate;
