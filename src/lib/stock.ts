import { ObjectId, type ClientSession, type Db } from 'mongodb';

export type StockReservation = { id: string; qty: number };

// Product ids are the Mongo _id as a string; older documents may use a plain string _id, so match both forms.
const idFilter = (id: string) => ({ _id: { $in: ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id] } } as any);

/**
 * Takes the purchased quantities out of stock, all or nothing (call inside a transaction). A product with no stock number
 * (stock left empty in Admin > Products) is unlimited and is not touched. Throws if any product has too little stock.
 */
export async function reserveStock(db: Db, session: ClientSession, lines: { id: string; name: string; qty: number }[]) {
  const products = db.collection<any>('products');
  const reserved: StockReservation[] = [];
  for (const line of lines) {
    const taken = await products.updateOne({ ...idFilter(line.id), stock: { $type: 'number', $gte: line.qty } }, { $inc: { stock: -line.qty }, $set: { updatedAt: new Date() } }, { session });
    if (taken.modifiedCount) { reserved.push({ id: line.id, qty: line.qty }); continue; }
    const product = await products.findOne(idFilter(line.id), { session, projection: { stock: 1 } });
    if (product && typeof product.stock === 'number') throw new Error(product.stock > 0 ? `Only ${product.stock} of ${line.name} left in stock.` : `${line.name} is out of stock.`);
  }
  return reserved;
}

/** Puts reserved quantities back (a rejected payment). Only products that track a stock number are changed. */
export async function releaseStock(db: Db, session: ClientSession, reserved: StockReservation[] = []) {
  const products = db.collection<any>('products');
  for (const item of reserved) await products.updateOne({ ...idFilter(item.id), stock: { $type: 'number' } }, { $inc: { stock: item.qty }, $set: { updatedAt: new Date() } }, { session });
}
