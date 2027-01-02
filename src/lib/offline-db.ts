/**
 * Offline Database - IndexedDB layer for 100% local (offline-first) architecture
 * All app data (users, categories, products, transactions, ...) lives here —
 * there is NO cloud/server database.
 */

import { openDB, type IDBPDatabase } from 'idb';
import { Bill, BillingSettings } from './types';
import type { DuePaymentPlan, DuePaymentRecord } from './types';
import type { AuditLog, ProductCode, StaffUser, StockAdjustment } from './types';
import type { GoodsReceipt, GoodsReceiptItem, PurchaseItem, PurchaseOrder } from './types';
import type { LabelJob } from './types';
import type { DamagedMovement } from './types';
import type { ReturnExchange, SerialItem } from './types';

const DB_NAME = 'ps-telecom-offline';
// v10 (v2.23.0): + 'dueEntries' — custom due ledger (customer/product photos,
// amount, payment schedule/kisti) managed from the Admin Panel + Due Book.
// v11 (v2.38.0): + 'extraIncome' — extra income entries added to profit.
// v12 (v2.46.0): + 'duePlans' — per-customer payment schedule (kisti plan)
// for the Due Book সব বাকি tab.
// v13 (v2.56.0): + 'productCodes' | 'adjustments' | 'auditLogs' | 'staffUsers'
// — PRD Smart Scanner & Inventory Management. ADDITIVE ONLY: existing stores
// and rows are untouched; the upgrade only creates the four new stores.
// v14 (v2.64.0): + 'purchases' | 'purchaseItems' | 'goodsReceipts' |
// 'goodsReceiptItems' — Master PRD v2.0 Phase 2 (Purchase Management & Goods
// Receiving). ADDITIVE ONLY: existing stores and rows are untouched; the
// upgrade only creates the four new stores.
// v15 (v2.65.0): + 'labelJobs' — Master PRD v2.0 Phase 3 (Barcode/QR & Label
// Printing Management). One job per product line carrying quantity +
// printed/verified counters (risk R5: NEVER one row per physical label).
// ADDITIVE ONLY: existing stores and rows are untouched.
// v16 (v2.66.0): + 'damagedMovements' — Master PRD v2.0 Phase 4 (Inventory
// Management, owner decision R4): the damaged-state ledger (append-only).
// products gains the additive optional mirror `damagedQty` — legacy rows
// decode untouched (absent = 0 damaged). ADDITIVE ONLY: existing stores,
// rows and indexes are untouched.
// v17 (v2.68.0): + 'serialItems' | 'returnExchanges' — Master PRD v2.0
// Phase 6 (Serial/IMEI Tracking, Returns & Exchange). serialItems = the
// per-unit registry (IMEI1/IMEI2/serial/item barcode + warranty + lifecycle
// available→sold→returned); returnExchanges = append-only credit notes
// (per-item returns vs the original invoice + exchange records).
// ADDITIVE ONLY: existing stores, rows and indexes are untouched.
const DB_VERSION = 17;

// ============ LOCAL USERS (authentication) ============

export interface LocalUserRecord {
  id: string;
  name: string;
  email: string; // always stored lowercase
  // "pbkdf2$310000$<saltB64>$<hashB64>" (current) or legacy "salt:sha256" hex
  // (still verified; transparently upgraded to PBKDF2 on next successful login)
  password: string;
  shopName: string;
  role: string;
  language: string;
  theme: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfflineDBSchema {
  categories: {
    key: string;
    value: {
      id: string;
      name: string;
      image: string;
      userId: string;
      createdAt: string;
      updatedAt: string;
      _count?: { products: number };
      _synced: number; // timestamp of last sync
      _dirty: number; // 0 = synced, >0 = needs upload
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  products: {
    key: string;
    value: {
      id: string;
      name: string;
      categoryId: string;
      quantity: number;
      boxNumber: string;
      serialNumber?: string;
      serialNumbers?: string[];
      purchasePrice: number;
      sellingPrice: number;
      lowStockThreshold: number;
      /** v2.56.0 PRD — additive optional catalog fields (mirror of the
       *  Product type additions; legacy rows lack them). */
      sku?: string;
      barcode?: string;
      brand?: string;
      modelNumber?: string;
      unit?: string;
      imageUrl?: string;
      status?: 'active' | 'archived';
      internalCode?: string;
      /** v2.66.0 Phase 4 (R4) — tracked damaged state (mirror of the Product
       *  type addition; legacy rows lack it ⇒ 0). NOT sellable stock. */
      damagedQty?: number;
      /** v2.81.0 Label Center — stickers already generated (mirror of the
       *  Product type addition; legacy rows lack it ⇒ 0). */
      labelsGenerated?: number;
      userId: string;
      createdAt: string;
      updatedAt: string;
      category?: { id: string; name: string; image: string };
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-categoryId': string; 'by-dirty': number };
  };
  transactions: {
    key: string;
    value: {
      id: string;
      productId: string;
      type: 'STOCK_IN' | 'STOCK_OUT' | 'SELL';
      quantity: number;
      unitPrice: number;
      totalAmount: number;
      date: string;
      userId: string;
      createdAt: string;
      product?: { id: string; name: string; purchasePrice: number; sellingPrice: number };
      /** v2.47.0 audit — stock-correction mirror row (not a real sale). */
      correction?: boolean;
      /** v2.52.0 audit — the bill created for this sale was voided: the row
       *  keeps its stock movement but is no longer a revenue sale. */
      billDeleted?: boolean;
      /** v2.61.0 PRD Phase 8 (owner D7.2) — the bill was CANCELLED (not
       *  deleted): the row stays in history, revenue/profit/cash skip it,
       *  and the goods returned via the reversal STOCK_IN rows. */
      billCancelled?: boolean;
      /** v2.56.0 PRD — stock-out reason / reference / note / stock-level
       *  audit trail / reversal link / acting user (mirror of the Transaction
       *  type additions; legacy rows lack them → old semantics). */
      reason?: string;
      referenceNo?: string;
      /** v2.58.0 PRD Phase 5 — supplier name on STOCK_IN rows. */
      supplier?: string;
      note?: string;
      previousStock?: number;
      newStock?: number;
      reversedTxId?: string;
      /** v2.68.0 Phase 6 — return/exchange credit + restock rows: links and
       *  the cash actually paid back. Additive optional — legacy rows decode
       *  untouched. */
      returnId?: string;
      returnOfBillId?: string;
      returnCashOut?: number;
      createdBy?: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-date': string; 'by-dirty': number };
  };
  expenses: {
    key: string;
    value: {
      id: string;
      userId: string;
      date: string;
      amount: number;
      category: string;
      description: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  cashEntries: {
    key: string;
    value: {
      id: string;
      userId: string;
      date: string;
      handCash: number;
      liquidCash: number;
      note: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  syncMeta: {
    key: string;
    value: {
      key: string;
      userId: string;
      lastSync: number;
      data: unknown;
    };
    indexes: { 'by-userId': string };
  };
  pendingDeletes: {
    key: string;
    value: {
      id: string; // composite: storeName:itemId
      storeName: string;
      itemId: string;
      userId: string;
      deletedAt: number;
    };
    indexes: { 'by-userId': string; 'by-storeName': string };
  };
  serviceTransactions: {
    key: string;
    value: {
      id: string;
      userId: string;
      categoryType: 'repairing' | 'withdraw-deposit';
      transactionType: 'income' | 'expense';
      amount: number;
      purpose: string;
      date: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-categoryType': string; 'by-date': string; 'by-dirty': number };
  };
  users: {
    key: string;
    value: LocalUserRecord;
    indexes: { 'by-email': string };
  };
  bills: {
    key: string;
    // v2.31.0 — mirrors the real Bill type (was a stale partial copy that
    // drifted: customerAddress, gstMode, taxableValue, cgst/sgst, categoryName
    // and serialNumbers were missing). Runtime behaviour unchanged — IDB is
    // schemaless; this only makes the compiler see what we actually store.
    // _synced/_dirty are OPTIONAL because bill-create paths don't set them —
    // the sync layer stamps them on afterwards (same as the old inline type).
    value: Bill & {
      _synced?: number; // timestamp of last sync
      _dirty?: number; // 0 = synced, >0 = needs upload
    };
    indexes: { 'by-userId': string; 'by-date': string };
  };
  billingSettings: {
    key: string; // userId
    // v2.31.0 — mirrors the real BillingSettings type (gstMode, adminPin,
    // billTemplate, thermalWidthMm were missing from the old inline copy).
    value: BillingSettings & {
      _synced?: number; // timestamp of last sync
      _dirty?: number; // 0 = synced, >0 = needs upload
    };
    indexes: Record<never, never>;
  };
  staffPayments: {
    key: string;
    value: {
      id: string;
      userId: string;
      date: string;
      staffName: string;
      staffPhone: string;
      kind: 'salary' | 'advance' | 'bonus' | 'other';
      amount: number;
      note: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  investments: {
    key: string;
    value: {
      id: string;
      userId: string;
      date: string;      // YYYY-MM-DD (local)
      amount: number;
      purpose: string;   // what the cash is invested for
      note: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  dueEntries: {
    key: string;
    value: {
      id: string;
      userId: string;
      customerName: string;
      customerMobile: string;
      /** Compressed JPEG data URLs — kept small so the encrypted sync
       *  payload (MAX_PAYLOAD_JSON 200 KB) always fits. */
      customerPhotoDataUrl?: string;
      productName: string;
      productPhotoDataUrl?: string;
      amount: number;      // total due (₹)
      paidAmount: number;  // collected so far (₹)
      schedule: {
        id: string;
        dueDate: string;   // YYYY-MM-DD
        amount: number;
        paidAmount: number;
        paidAt?: string;
      }[];                 // payment schedule (kisti) — may be empty
      /** v2.45.0 — append-only installment payment ledger (amount+date+time+method). */
      duePayments?: DuePaymentRecord[];
      note: string;
      date: string;        // YYYY-MM-DD (local) — credit given on
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  extraIncome: {
    key: string;
    value: {
      id: string;
      userId: string;
      sourceName: string;
      amount: number;      // ₹ — added directly to profit for `date`
      date: string;        // YYYY-MM-DD (local)
      note: string;
      createdAt: string;
      updatedAt: string;
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  duePlans: {
    key: string;
    value: DuePaymentPlan & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  productCodes: {
    key: string;
    value: ProductCode & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-code': string; 'by-productId': string; 'by-dirty': number };
  };
  adjustments: {
    key: string;
    value: StockAdjustment & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-status': string; 'by-dirty': number };
  };
  auditLogs: {
    key: string;
    value: AuditLog & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  staffUsers: {
    key: string;
    value: StaffUser & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-dirty': number };
  };
  purchases: {
    key: string;
    value: PurchaseOrder & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-status': string; 'by-dirty': number };
  };
  purchaseItems: {
    key: string;
    value: PurchaseItem & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-purchaseId': string; 'by-productId': string; 'by-dirty': number };
  };
  goodsReceipts: {
    key: string;
    value: GoodsReceipt & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-purchaseId': string; 'by-status': string; 'by-dirty': number };
  };
  goodsReceiptItems: {
    key: string;
    value: GoodsReceiptItem & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-receiptId': string; 'by-dirty': number };
  };
  labelJobs: {
    key: string;
    value: LabelJob & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-status': string; 'by-productId': string; 'by-dirty': number };
  };
  damagedMovements: {
    key: string;
    value: DamagedMovement & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-productId': string; 'by-kind': string; 'by-dirty': number };
  };
  serialItems: {
    key: string;
    value: SerialItem & {
      _synced: number;
      _dirty: number;
    };
    indexes: {
      'by-userId': string;
      'by-productId': string;
      'by-status': string;
      'by-imei1': string;
      'by-dirty': number;
    };
  };
  returnExchanges: {
    key: string;
    value: ReturnExchange & {
      _synced: number;
      _dirty: number;
    };
    indexes: { 'by-userId': string; 'by-billId': string; 'by-kind': string; 'by-dirty': number };
  };
}

let dbPromise: Promise<IDBPDatabase<OfflineDBSchema>> | null = null;

/**
 * Direct DB handle — used for multi-store atomic transactions
 * (e.g. stock updates that must touch products + transactions together).
 */
export function getOfflineDB(): Promise<IDBPDatabase<OfflineDBSchema>> {
  return getDB();
}

function getDB(): Promise<IDBPDatabase<OfflineDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<OfflineDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (!db.objectStoreNames.contains('categories')) {
          const catStore = db.createObjectStore('categories', { keyPath: 'id' });
          catStore.createIndex('by-userId', 'userId');
          catStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('products')) {
          const prodStore = db.createObjectStore('products', { keyPath: 'id' });
          prodStore.createIndex('by-userId', 'userId');
          prodStore.createIndex('by-categoryId', 'categoryId');
          prodStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('transactions')) {
          const txnStore = db.createObjectStore('transactions', { keyPath: 'id' });
          txnStore.createIndex('by-userId', 'userId');
          txnStore.createIndex('by-date', 'date');
          txnStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('expenses')) {
          const expStore = db.createObjectStore('expenses', { keyPath: 'id' });
          expStore.createIndex('by-userId', 'userId');
          expStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('cashEntries')) {
          const cashStore = db.createObjectStore('cashEntries', { keyPath: 'id' });
          cashStore.createIndex('by-userId', 'userId');
          cashStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('syncMeta')) {
          const metaStore = db.createObjectStore('syncMeta', { keyPath: 'key' });
          metaStore.createIndex('by-userId', 'userId');
        }
        if (!db.objectStoreNames.contains('pendingDeletes')) {
          const delStore = db.createObjectStore('pendingDeletes', { keyPath: 'id' });
          delStore.createIndex('by-userId', 'userId');
          delStore.createIndex('by-storeName', 'storeName');
        }
        if (!db.objectStoreNames.contains('serviceTransactions')) {
          const svcStore = db.createObjectStore('serviceTransactions', { keyPath: 'id' });
          svcStore.createIndex('by-userId', 'userId');
          svcStore.createIndex('by-categoryType', 'categoryType');
          svcStore.createIndex('by-date', 'date');
          svcStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('users')) {
          const userStore = db.createObjectStore('users', { keyPath: 'id' });
          userStore.createIndex('by-email', 'email');
        }
        if (!db.objectStoreNames.contains('bills')) {
          const billStore = db.createObjectStore('bills', { keyPath: 'id' });
          billStore.createIndex('by-userId', 'userId');
          billStore.createIndex('by-date', 'date');
        }
        if (!db.objectStoreNames.contains('billingSettings')) {
          db.createObjectStore('billingSettings', { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains('staffPayments')) {
          const staffStore = db.createObjectStore('staffPayments', { keyPath: 'id' });
          staffStore.createIndex('by-userId', 'userId');
          staffStore.createIndex('by-dirty', '_dirty');
        }
        // v9: Others Invest — additive, safe on every existing device.
        if (!db.objectStoreNames.contains('investments')) {
          const invStore = db.createObjectStore('investments', { keyPath: 'id' });
          invStore.createIndex('by-userId', 'userId');
          invStore.createIndex('by-dirty', '_dirty');
        }
        // v10 (v2.23.0): Due Entry — custom customer credit ledger with photos
        // and a payment schedule. Additive, safe on every existing device.
        if (!db.objectStoreNames.contains('dueEntries')) {
          const dueStore = db.createObjectStore('dueEntries', { keyPath: 'id' });
          dueStore.createIndex('by-userId', 'userId');
          dueStore.createIndex('by-dirty', '_dirty');
        }
        // v11 (v2.38.0): Extra Income — additive, safe on every existing device.
        if (!db.objectStoreNames.contains('extraIncome')) {
          const eiStore = db.createObjectStore('extraIncome', { keyPath: 'id' });
          eiStore.createIndex('by-userId', 'userId');
          eiStore.createIndex('by-dirty', '_dirty');
        }
        // v12 (v2.46.0): Due Payment Plans — kisti schedule per Due Book customer.
        // Additive, safe on every existing device.
        if (!db.objectStoreNames.contains('duePlans')) {
          const planStore = db.createObjectStore('duePlans', { keyPath: 'id' });
          planStore.createIndex('by-userId', 'userId');
          planStore.createIndex('by-dirty', '_dirty');
        }
        // v13 (v2.56.0): PRD Smart Scanner & Inventory — four additive stores.
        // Safe on every existing device: nothing existing is touched.
        if (!db.objectStoreNames.contains('productCodes')) {
          const pcStore = db.createObjectStore('productCodes', { keyPath: 'id' });
          pcStore.createIndex('by-userId', 'userId');
          pcStore.createIndex('by-code', 'code');
          pcStore.createIndex('by-productId', 'productId');
          pcStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('adjustments')) {
          const adjStore = db.createObjectStore('adjustments', { keyPath: 'id' });
          adjStore.createIndex('by-userId', 'userId');
          adjStore.createIndex('by-status', 'status');
          adjStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('auditLogs')) {
          const logStore = db.createObjectStore('auditLogs', { keyPath: 'id' });
          logStore.createIndex('by-userId', 'userId');
          logStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('staffUsers')) {
          const suStore = db.createObjectStore('staffUsers', { keyPath: 'id' });
          suStore.createIndex('by-userId', 'userId');
          suStore.createIndex('by-dirty', '_dirty');
        }
        // v14 (v2.64.0): Master PRD Phase 2 — Purchase Management & Goods
        // Receiving. Four additive stores; nothing existing is touched.
        if (!db.objectStoreNames.contains('purchases')) {
          const poStore = db.createObjectStore('purchases', { keyPath: 'id' });
          poStore.createIndex('by-userId', 'userId');
          poStore.createIndex('by-status', 'status');
          poStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('purchaseItems')) {
          const piStore = db.createObjectStore('purchaseItems', { keyPath: 'id' });
          piStore.createIndex('by-userId', 'userId');
          piStore.createIndex('by-purchaseId', 'purchaseId');
          piStore.createIndex('by-productId', 'productId');
          piStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('goodsReceipts')) {
          const grStore = db.createObjectStore('goodsReceipts', { keyPath: 'id' });
          grStore.createIndex('by-userId', 'userId');
          grStore.createIndex('by-purchaseId', 'purchaseId');
          grStore.createIndex('by-status', 'status');
          grStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('goodsReceiptItems')) {
          const griStore = db.createObjectStore('goodsReceiptItems', { keyPath: 'id' });
          griStore.createIndex('by-userId', 'userId');
          griStore.createIndex('by-receiptId', 'receiptId');
          griStore.createIndex('by-dirty', '_dirty');
        }
        // v15 (v2.65.0): Master PRD Phase 3 — Label print jobs. One additive
        // store; nothing existing is touched.
        if (!db.objectStoreNames.contains('labelJobs')) {
          const ljStore = db.createObjectStore('labelJobs', { keyPath: 'id' });
          ljStore.createIndex('by-userId', 'userId');
          ljStore.createIndex('by-status', 'status');
          ljStore.createIndex('by-productId', 'productId');
          ljStore.createIndex('by-dirty', '_dirty');
        }
        // v16 (v2.66.0): Master PRD Phase 4 — damaged-state ledger (R4).
        // One additive store; nothing existing is touched.
        if (!db.objectStoreNames.contains('damagedMovements')) {
          const dmStore = db.createObjectStore('damagedMovements', { keyPath: 'id' });
          dmStore.createIndex('by-userId', 'userId');
          dmStore.createIndex('by-productId', 'productId');
          dmStore.createIndex('by-kind', 'kind');
          dmStore.createIndex('by-dirty', '_dirty');
        }
        // v17 (v2.68.0): Master PRD Phase 6 — per-unit serial/IMEI registry
        // + append-only returns & exchange credit notes. Two additive
        // stores; nothing existing is touched.
        if (!db.objectStoreNames.contains('serialItems')) {
          const siStore = db.createObjectStore('serialItems', { keyPath: 'id' });
          siStore.createIndex('by-userId', 'userId');
          siStore.createIndex('by-productId', 'productId');
          siStore.createIndex('by-status', 'status');
          siStore.createIndex('by-imei1', 'imei1');
          siStore.createIndex('by-dirty', '_dirty');
        }
        if (!db.objectStoreNames.contains('returnExchanges')) {
          const reStore = db.createObjectStore('returnExchanges', { keyPath: 'id' });
          reStore.createIndex('by-userId', 'userId');
          reStore.createIndex('by-billId', 'billId');
          reStore.createIndex('by-kind', 'kind');
          reStore.createIndex('by-dirty', '_dirty');
        }
      },
    }).catch((err) => {
      // Don't cache a rejected promise forever (private mode, quota, corruption) —
      // allow the next call to retry opening the database.
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

// ============ GENERIC OPERATIONS ============

async function getAllByUser<K extends keyof OfflineDBSchema>(
  storeName: K,
  userId: string
): Promise<OfflineDBSchema[K]['value'][]> {
  const db = await getDB();
  const all = await db.getAllFromIndex(storeName, 'by-userId', userId);
  return all;
}

async function putItem<K extends keyof OfflineDBSchema>(
  storeName: K,
  item: OfflineDBSchema[K]['value']
): Promise<void> {
  const db = await getDB();
  await db.put(storeName, item);
}

async function putBulk<K extends keyof OfflineDBSchema>(
  storeName: K,
  items: OfflineDBSchema[K]['value'][]
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(storeName, 'readwrite');
  for (const item of items) {
    await tx.store.put(item);
  }
  await tx.done;
}

async function deleteItem<K extends keyof OfflineDBSchema>(
  storeName: K,
  id: string
): Promise<void> {
  const db = await getDB();
  await db.delete(storeName, id);
}

// ============ CATEGORIES ============

export const offlineCategories = {
  getAll: (userId: string) => getAllByUser('categories', userId),
  put: (cat: OfflineDBSchema['categories']['value']) => putItem('categories', cat),
  putBulk: (cats: OfflineDBSchema['categories']['value'][]) => putBulk('categories', cats),
  delete: (id: string) => deleteItem('categories', id),
};

// ============ PRODUCTS ============

export const offlineProducts = {
  getAll: (userId: string) => getAllByUser('products', userId),
  // ⚡ Direct key get — O(1) instead of loading the user's whole product list
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('products', id);
  },
  put: (prod: OfflineDBSchema['products']['value']) => putItem('products', prod),
  putBulk: (prods: OfflineDBSchema['products']['value'][]) => putBulk('products', prods),
  delete: (id: string) => deleteItem('products', id),
  getByCategory: async (userId: string, categoryId: string) => {
    const db = await getDB();
    const all = await db.getAllFromIndex('products', 'by-userId', userId);
    return all.filter(p => p.categoryId === categoryId);
  },
  search: async (userId: string, query: string) => {
    const db = await getDB();
    const all = await db.getAllFromIndex('products', 'by-userId', userId);
    const q = query.toLowerCase();
    // v2.55.0 audit — a legacy/cloud product row without `name` threw here
    // and killed the whole products search (String guard).
    return all.filter(p => String(p.name || '').toLowerCase().includes(q));
  },
};

// ============ TRANSACTIONS ============

export const offlineTransactions = {
  getAll: (userId: string) => getAllByUser('transactions', userId),
  put: (txn: OfflineDBSchema['transactions']['value']) => putItem('transactions', txn),
  putBulk: (txns: OfflineDBSchema['transactions']['value'][]) => putBulk('transactions', txns),
  delete: (id: string) => deleteItem('transactions', id),
};

// ============ EXPENSES ============

export const offlineExpenses = {
  getAll: (userId: string) => getAllByUser('expenses', userId),
  put: (exp: OfflineDBSchema['expenses']['value']) => putItem('expenses', exp),
  putBulk: (exps: OfflineDBSchema['expenses']['value'][]) => putBulk('expenses', exps),
  delete: (id: string) => deleteItem('expenses', id),
};

// ============ CASH ENTRIES ============

export const offlineCashEntries = {
  getAll: (userId: string) => getAllByUser('cashEntries', userId),
  put: (entry: OfflineDBSchema['cashEntries']['value']) => putItem('cashEntries', entry),
  putBulk: (entries: OfflineDBSchema['cashEntries']['value'][]) => putBulk('cashEntries', entries),
  delete: (id: string) => deleteItem('cashEntries', id),
};

// ============ SERVICE TRANSACTIONS ============

export const offlineServiceTransactions = {
  getAll: (userId: string) => getAllByUser('serviceTransactions', userId),
  put: (svc: OfflineDBSchema['serviceTransactions']['value']) => putItem('serviceTransactions', svc),
  putBulk: (svcs: OfflineDBSchema['serviceTransactions']['value'][]) => putBulk('serviceTransactions', svcs),
  delete: (id: string) => deleteItem('serviceTransactions', id),
};

// ============ BILLS (e-Bill / Invoice) ============

export const offlineBills = {
  getAll: (userId: string) => getAllByUser('bills', userId),
  put: (bill: OfflineDBSchema['bills']['value']) => putItem('bills', bill),
  putBulk: (bills: OfflineDBSchema['bills']['value'][]) => putBulk('bills', bills),
  delete: (id: string) => deleteItem('bills', id),
};

// ============ STAFF PAYMENTS ============

export const offlineStaffPayments = {
  getAll: (userId: string) => getAllByUser('staffPayments', userId),
  put: (row: OfflineDBSchema['staffPayments']['value']) => putItem('staffPayments', row),
  putBulk: (rows: OfflineDBSchema['staffPayments']['value'][]) => putBulk('staffPayments', rows),
  delete: (id: string) => deleteItem('staffPayments', id),
};

// ============ INVESTMENTS (Others Invest — cash into the business) ============

export const offlineInvestments = {
  getAll: (userId: string) => getAllByUser('investments', userId),
  put: (row: OfflineDBSchema['investments']['value']) => putItem('investments', row),
  putBulk: (rows: OfflineDBSchema['investments']['value'][]) => putBulk('investments', rows),
  delete: (id: string) => deleteItem('investments', id),
};

// ============ DUE ENTRIES (বাকি এন্ট্রি — custom credit ledger) ============

export const offlineDueEntries = {
  getAll: (userId: string) => getAllByUser('dueEntries', userId),
  // ⚡ Direct key get — O(1) for payment recording on one entry
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('dueEntries', id);
  },
  put: (row: OfflineDBSchema['dueEntries']['value']) => putItem('dueEntries', row),
  putBulk: (rows: OfflineDBSchema['dueEntries']['value'][]) => putBulk('dueEntries', rows),
  delete: (id: string) => deleteItem('dueEntries', id),
};

// ============ EXTRA INCOME (v2.38.0 — added directly to profit) ============

export const offlineExtraIncome = {
  getAll: (userId: string) => getAllByUser('extraIncome', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('extraIncome', id);
  },
  put: (row: OfflineDBSchema['extraIncome']['value']) => putItem('extraIncome', row),
  putBulk: (rows: OfflineDBSchema['extraIncome']['value'][]) => putBulk('extraIncome', rows),
  delete: (id: string) => deleteItem('extraIncome', id),
};

// ============ DUE PAYMENT PLANS (v2.46.0 — kisti schedule per customer) ============

export const offlineDuePlans = {
  getAll: (userId: string) => getAllByUser('duePlans', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('duePlans', id);
  },
  put: (row: OfflineDBSchema['duePlans']['value']) => putItem('duePlans', row),
  putBulk: (rows: OfflineDBSchema['duePlans']['value'][]) => putBulk('duePlans', rows),
  delete: (id: string) => deleteItem('duePlans', id),
};

// ============ PRODUCT BARCODE / QR MAP (v2.56.0 — Smart Scanner) ============

export const offlineProductCodes = {
  getAll: (userId: string) => getAllByUser('productCodes', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('productCodes', id);
  },
  /** All codes with this exact value (any user) — the caller filters by
   *  userId. O(1) index read, powers the duplicate guard + scan lookup. */
  getAllByCode: async (code: string) => {
    const db = await getDB();
    return db.getAllFromIndex('productCodes', 'by-code', code);
  },
  getByProduct: async (userId: string, productId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('productCodes', 'by-productId', productId);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['productCodes']['value']) => putItem('productCodes', row),
  putBulk: (rows: OfflineDBSchema['productCodes']['value'][]) => putBulk('productCodes', rows),
  delete: (id: string) => deleteItem('productCodes', id),
};

// ============ STOCK ADJUSTMENT REQUESTS (v2.56.0) ============

export const offlineAdjustments = {
  getAll: (userId: string) => getAllByUser('adjustments', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('adjustments', id);
  },
  getByStatus: async (userId: string, status: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('adjustments', 'by-status', status);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['adjustments']['value']) => putItem('adjustments', row),
  putBulk: (rows: OfflineDBSchema['adjustments']['value'][]) => putBulk('adjustments', rows),
  delete: (id: string) => deleteItem('adjustments', id),
};

// ============ INVENTORY AUDIT LOG (v2.56.0) ============

export const offlineAuditLogs = {
  getAll: (userId: string) => getAllByUser('auditLogs', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('auditLogs', id);
  },
  put: (row: OfflineDBSchema['auditLogs']['value']) => putItem('auditLogs', row),
  putBulk: (rows: OfflineDBSchema['auditLogs']['value'][]) => putBulk('auditLogs', rows),
  delete: (id: string) => deleteItem('auditLogs', id),
};

// ============ STAFF USERS (v2.56.0 — app-side RBAC) ============

export const offlineStaffUsers = {
  getAll: (userId: string) => getAllByUser('staffUsers', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('staffUsers', id);
  },
  put: (row: OfflineDBSchema['staffUsers']['value']) => putItem('staffUsers', row),
  putBulk: (rows: OfflineDBSchema['staffUsers']['value'][]) => putBulk('staffUsers', rows),
  delete: (id: string) => deleteItem('staffUsers', id),
};

// ============ PURCHASE ORDERS (v2.64.0 — Master PRD Phase 2) ============

export const offlinePurchases = {
  getAll: (userId: string) => getAllByUser('purchases', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('purchases', id);
  },
  getByStatus: async (userId: string, status: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('purchases', 'by-status', status);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['purchases']['value']) => putItem('purchases', row),
  putBulk: (rows: OfflineDBSchema['purchases']['value'][]) => putBulk('purchases', rows),
  delete: (id: string) => deleteItem('purchases', id),
};

export const offlinePurchaseItems = {
  getAll: (userId: string) => getAllByUser('purchaseItems', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('purchaseItems', id);
  },
  getByPurchase: async (userId: string, purchaseId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('purchaseItems', 'by-purchaseId', purchaseId);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['purchaseItems']['value']) => putItem('purchaseItems', row),
  putBulk: (rows: OfflineDBSchema['purchaseItems']['value'][]) => putBulk('purchaseItems', rows),
  delete: (id: string) => deleteItem('purchaseItems', id),
};

export const offlineGoodsReceipts = {
  getAll: (userId: string) => getAllByUser('goodsReceipts', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('goodsReceipts', id);
  },
  getByPurchase: async (userId: string, purchaseId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('goodsReceipts', 'by-purchaseId', purchaseId);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['goodsReceipts']['value']) => putItem('goodsReceipts', row),
  putBulk: (rows: OfflineDBSchema['goodsReceipts']['value'][]) => putBulk('goodsReceipts', rows),
  delete: (id: string) => deleteItem('goodsReceipts', id),
};

export const offlineGoodsReceiptItems = {
  getAll: (userId: string) => getAllByUser('goodsReceiptItems', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('goodsReceiptItems', id);
  },
  getByReceipt: async (userId: string, receiptId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('goodsReceiptItems', 'by-receiptId', receiptId);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['goodsReceiptItems']['value']) => putItem('goodsReceiptItems', row),
  putBulk: (rows: OfflineDBSchema['goodsReceiptItems']['value'][]) => putBulk('goodsReceiptItems', rows),
  delete: (id: string) => deleteItem('goodsReceiptItems', id),
};

// ============ LABEL PRINT JOBS (v2.65.0 — Master PRD Phase 3) ============

export const offlineLabelJobs = {
  getAll: (userId: string) => getAllByUser('labelJobs', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('labelJobs', id);
  },
  getByStatus: async (userId: string, status: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('labelJobs', 'by-status', status);
    return rows.filter((r) => r.userId === userId);
  },
  getByProduct: async (userId: string, productId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('labelJobs', 'by-productId', productId);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['labelJobs']['value']) => putItem('labelJobs', row),
  putBulk: (rows: OfflineDBSchema['labelJobs']['value'][]) => putBulk('labelJobs', rows),
  delete: (id: string) => deleteItem('labelJobs', id),
};

// ============ DAMAGED-STOCK LEDGER (v2.66.0 — Master PRD Phase 4, R4) ============

/** Append-only damaged-state ledger. NO delete API on purpose — history is
 *  never rewritten (only clearOfflineData / backup-restore wipe it). */
export const offlineDamagedMovements = {
  getAll: (userId: string) => getAllByUser('damagedMovements', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('damagedMovements', id);
  },
  getByProduct: async (userId: string, productId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('damagedMovements', 'by-productId', productId);
    return rows.filter((r) => r.userId === userId);
  },
  getByKind: async (userId: string, kind: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('damagedMovements', 'by-kind', kind);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['damagedMovements']['value']) => putItem('damagedMovements', row),
  putBulk: (rows: OfflineDBSchema['damagedMovements']['value'][]) => putBulk('damagedMovements', rows),
};

// ============ SERIAL/IMEI REGISTRY (v2.68.0 — Master PRD Phase 6) ============

/** Per-unit registry. NO delete API on purpose — the registry is inventory
 *  history (identity edits go through the update service; rows are wiped
 *  only by clearOfflineData / backup-restore). */
export const offlineSerialItems = {
  getAll: (userId: string) => getAllByUser('serialItems', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('serialItems', id);
  },
  /** All registry rows carrying this exact IMEI1 (any user) — O(1) index
   *  read; the caller filters by userId (a shared device's other account may
   *  track the same physical phone). Powers the duplicate guard. */
  getAllByImei: async (imei1: string) => {
    const db = await getDB();
    return db.getAllFromIndex('serialItems', 'by-imei1', imei1);
  },
  getByProduct: async (userId: string, productId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('serialItems', 'by-productId', productId);
    return rows.filter((r) => r.userId === userId);
  },
  getByStatus: async (userId: string, status: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('serialItems', 'by-status', status);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['serialItems']['value']) => putItem('serialItems', row),
  putBulk: (rows: OfflineDBSchema['serialItems']['value'][]) => putBulk('serialItems', rows),
};

// ============ RETURNS & EXCHANGES (v2.68.0 — Master PRD Phase 6) ============

/** Append-only credit notes. NO update-by-key API — a return is written once
 *  by createReturnOffline and never rewritten (only clearOfflineData /
 *  backup-restore wipe it). v2.78.0: the owner-facing record-only delete
 *  lives in offline-service (deleteReturnExchangeOffline) and goes through
 *  the tombstone pipeline; the CRUD surface here stays read/put-only. */
export const offlineReturnExchanges = {
  getAll: (userId: string) => getAllByUser('returnExchanges', userId),
  getById: async (id: string) => {
    const db = await getDB();
    return db.get('returnExchanges', id);
  },
  getByBill: async (userId: string, billId: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('returnExchanges', 'by-billId', billId);
    return rows.filter((r) => r.userId === userId);
  },
  getByKind: async (userId: string, kind: string) => {
    const db = await getDB();
    const rows = await db.getAllFromIndex('returnExchanges', 'by-kind', kind);
    return rows.filter((r) => r.userId === userId);
  },
  put: (row: OfflineDBSchema['returnExchanges']['value']) => putItem('returnExchanges', row),
  putBulk: (rows: OfflineDBSchema['returnExchanges']['value'][]) => putBulk('returnExchanges', rows),
};

// ============ CLEAR ALL ============

// NOTE: the legacy `syncMeta` / `pendingDeletes` object stores are kept in the
// schema (removing them would need a DB version bump); clearOfflineData still
// wipes them, and the old sync-era helper APIs around them are gone.

export async function clearOfflineData(userId: string): Promise<void> {
  const db = await getDB();
  const userStores = (
    ['categories', 'products', 'transactions', 'expenses', 'cashEntries', 'syncMeta', 'pendingDeletes', 'serviceTransactions', 'bills', 'staffPayments', 'investments', 'dueEntries', 'extraIncome', 'duePlans', 'productCodes', 'adjustments', 'auditLogs', 'staffUsers', 'purchases', 'purchaseItems', 'goodsReceipts', 'goodsReceiptItems', 'labelJobs', 'damagedMovements', 'serialItems', 'returnExchanges'] as const
  ).filter(s => db.objectStoreNames.contains(s));
  const txStores: (keyof OfflineDBSchema)[] = [...userStores];
  if (db.objectStoreNames.contains('billingSettings')) txStores.push('billingSettings');
  if (txStores.length === 0) return; // nothing to wipe (fresh/unknown DB)

  // ONE transaction across every store: Reset All Data either wipes ALL of the
  // user's rows or NONE of them (previously each store was a separate tx and
  // errors were silently swallowed, so a partial reset could go unnoticed).
  const tx = db.transaction(txStores, 'readwrite');

  for (const store of userStores) {
    const os = tx.objectStore(store);
    if (os.indexNames.contains('by-userId')) {
      const keys = await os.index('by-userId').getAllKeys(userId);
      for (const key of keys) void os.delete(key);
    } else {
      // Defensive fallback for a hypothetical legacy store without the index.
      const rows = await os.getAll();
      for (const row of rows) {
        if ((row as { userId?: string }).userId === userId) {
          void os.delete((row as { id: string }).id);
        }
      }
    }
  }

  // billingSettings is keyed by userId directly (no index)
  void tx.objectStore('billingSettings').delete(userId);

  // Rejects (and rolls back everything) on any failure — the caller surfaces it.
  await tx.done;
}
