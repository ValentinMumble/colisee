// The shops you buy from: Amazon, Cdiscount, AliExpress, Banggood, Decathlon, Darty, Fnac, IKEA, Materiel.net, Tradeinn, and the
// Alltricks, and the shops on PrestaShop (Matériel Vélo, Helidigital) and WooCommerce (Origin Hobbies). Each one's saved
// order pages read into facts, like the sites' readers in orders.ts: purchases only, in English, keyed by the shop's
// order number. Pure: no DOM, no Node. Each shop's reader is in its own file under shops/ (what they share is in
// shops/common.ts), and this file gives them out, so importers keep one place to read from.

export {readAliexpress} from './shops/aliexpress.js';
export {readAlltricksList, readAlltricksOrder} from './shops/alltricks.js';
export {readAmazon, readAmazonScans, readAmazonTracking} from './shops/amazon.js';
export {readBanggood} from './shops/banggood.js';
export {readCdiscount} from './shops/cdiscount.js';
export {settledToday, stageOf} from './shops/common.js';
export {readDarty} from './shops/darty.js';
export {readDecathlon} from './shops/decathlon.js';
export {readFnac} from './shops/fnac.js';
export {readIkea} from './shops/ikea.js';
export {readMaterielNetOrder, readMaterielNetRows} from './shops/materielnet.js';
export {readAnyShop} from './shops/other.js';
export {readPrestaShopPage} from './shops/prestashop.js';
export {readTradeinn, readTradeinnTracking} from './shops/tradeinn.js';
export {readWooCommercePage} from './shops/woocommerce.js';
