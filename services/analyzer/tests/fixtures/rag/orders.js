import { db } from "./db.js";

const TAX_RATE = 0.2;

/**
 * Total price of an order, including tax.
 */
export function orderTotal(order) {
  const subtotal = order.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  return subtotal * (1 + TAX_RATE);
}

export const loadOrder = async (id) => {
  const order = await db.orders.find(id);
  return order ?? null;
};

export class OrderService {
  constructor(repo) {
    this.repo = repo;
  }

  // Charge the customer for an order.
  async checkout(id) {
    const order = await loadOrder(id);
    return orderTotal(order);
  }

  static fromEnv() {
    return new OrderService(db);
  }
}

module.exports = { orderTotal };
