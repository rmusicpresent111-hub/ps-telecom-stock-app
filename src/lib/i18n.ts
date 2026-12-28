import { Language } from './types';

export type TranslationKeys = {
  // App
  appName: string;
  // Splash
  loading: string;
  // Tutorial
  next: string;
  skip: string;
  getStarted: string;
  // Language
  selectLanguage: string;
  selectLanguageDesc: string;
  bengali: string;
  english: string;
  hindi: string;
  continue: string;
  // Auth
  email: string;
  password: string;
  name: string;
  shopName: string;
  // Dashboard
  dashboard: string;
  totalItems: string;
  lowItems: string;
  todayTransaction: string;
  stockValue: string;
  categories: string;
  addCategory: string;
  searchProducts: string;
  addProduct: string;
  // Category Detail
  lowStock: string;
  stockIn: string;
  stockOut: string;
  instantSell: string;
  // Add Product
  productName: string;
  category: string;
  searchOrCreateCategory: string;
  createCategory: string;
  categoryCreated: string;
  quantity: string;
  boxNumber: string;
  purchasePrice: string;
  sellingPrice: string;
  save: string;
  cancel: string;
  // Products
  products: string;
  search: string;
  // Profit
  profit: string;
  daily: string;
  monthly: string;
  revenue: string;
  // History
  history: string;
  stockInLabel: string;
  stockOutLabel: string;
  sellLabel: string;
  date: string;
  // Profile
  profile: string;
  changeName: string;
  darkMode: string;
  lightMode: string;
  languageChange: string;
  reportDownload: string;
  backupRestore: string;
  backup: string;
  restore: string;
  resetAllData: string;
  // Reports
  reports: string;
  categoryWise: string;
  dailyReport: string;
  monthlyReport: string;
  item: string;
  sale: string;
  purchase: string;
  // Stock Operations
  stockInTitle: string;
  stockOutTitle: string;
  instantSellTitle: string;
  enterQuantity: string;
  price: string;
  confirm: string;
  // Invoice
  invoice: string;
  customerName: string;
  customerPhone: string;
  // Alerts
  lowStockAlert: string;
  lowStockMsg: string;
  // Misc
  noData: string;
  delete: string;
  edit: string;
  areYouSure: string;
  thisActionCannot: string;
  added: string;
  csvDownloaded: string;
  jsonDownloaded: string;
  updated: string;
  deleted: string;
  success: string;
  error: string;
  // Daily Book
  rent: string;
  electricity: string;
  transport: string;
  food: string;
  other: string;
  duplicateProduct: string;
  // Billing (e-Bill)
  billingSettings: string;
  billingSettingsDesc: string;
  // Cloud Sync (D1)
  d1SyncTitle: string;
  d1SyncDesc: string;
  d1SyncNow: string;
  d1LastSync: string;
  d1Never: string;
  d1StateSynced: string;
  d1StateSyncing: string;
  d1StateError: string;
  d1StateOffline: string;
  d1SetupTitle: string;
  d1SetupShort: string;
  d1CreateTab: string;
  d1JoinTab: string;
  d1IdLabel: string;
  d1PinLabel: string;
  d1PinConfirm: string;
  d1Generate: string;
  d1CreateBtn: string;
  d1JoinBtn: string;
  d1PinHint: string;
  d1JoinHint: string;
  d1ErrTaken: string;
  d1ErrNotFound: string;
  d1ErrWrongPin: string;
  d1ErrBadId: string;
  d1ErrBadPin: string;
  d1ErrMismatch: string;
  d1ErrOffline: string;
  d1ErrFail: string;
  d1ConnectedToast: string;
  d1DisconnectedToast: string;
  d1NotConnected: string;
  d1Disconnect: string;
  d1DisconnectConfirm: string;
  d1EncNote: string;
  transactions: string;
  expenses: string;
  shopAddress: string;
  shopPhone: string;
  proprietorName: string;
  billSharedWithPdf: string;
  directChatOpened: string;
  gstNumberLabel: string;
  enableGst: string;
  gstRate: string;
  defaultDiscount: string;
  upiId: string;
  signature: string;
  paymentQr: string;
  uploadImage: string;
  removeImage: string;
  billPrefix: string;
  thankYouNote: string;
  termsText: string;
  eBill: string;
  createEBill: string;
  skipEBill: string;
  eBillPromptDesc: string;
  bills: string;
  transactionsLabel: string;
  today: string;
  yesterday: string;
  subtotal: string;
  discount: string;
  gst: string;
  grandTotal: string;
  paidAmount: string;
  dueAmount: string;
  paymentMethod: string;
  cash: string;
  upi: string;
  card: string;
  due: string;
  note: string;
  generateBill: string;
  billSaved: string;
  viewPdf: string;
  sharePdf: string;
  whatsappSend: string;
  downloadPdf: string;
  // Bill templates + Bluetooth thermal printing (v2.31.0)
  billTemplate: string;
  billTemplateDesc: string;
  tplRoyalGold: string;
  tplRoyalGoldDesc: string;
  tplRoyalBlue: string;
  tplRoyalBlueDesc: string;
  tplClassicWhite: string;
  tplClassicWhiteDesc: string;
  tplModernDark: string;
  tplModernDarkDesc: string;
  tplThermal: string;
  tplThermalDesc: string;
  thermalWidth: string;
  thermalWidthDesc: string;
  bluetoothPrint: string;
  selectPrinter: string;
  pairedCount: string;
  noPairedPrinter: string;
  printing: string;
  printSent: string;
  printFailed: string;
  printWebHint: string;
  bluetoothBusy: string;
  pdfAttachManually: string;
  shareOpenInNewTab: string;
  makeBill: string;
  deleteBill: string;
  billDeleted: string;
  viewBill: string;
  soldAmount: string;
  // Due Book (customer credit tracking)
  dueBook: string;
  dueBookDesc: string;
  // Extra Income (v2.38.0 — added directly to profit)
  extraIncome: string;
  extraIncomeDesc: string;
  eiSource: string;
  eiSourcePh: string;
  eiAmount: string;
  eiDate: string;
  eiNote: string;
  eiNotePh: string;
  eiAdd: string;
  eiAdding: string;
  eiToday: string;
  eiTotal: string;
  eiHistory: string;
  eiEmpty: string;
  eiEmptyBody: string;
  eiAdded: string;
  eiDeleted: string;
  eiDelTitle: string;
  eiDelBody: string;
  eiProfitHint: string;
  eiInvalid: string;
  totalDue: string;
  dueCustomersLabel: string;
  dueBillsLabel: string;
  markPaid: string;
  markPaidConfirm: string;
  paymentRecorded: string;
  whatsappRemind: string;
  noDues: string;
  noDuesDesc: string;
  searchDueCustomer: string;
  dueRemindMsg: string;
  // Due Entry (custom credit ledger, v2.23.0)
  deTabBill: string;
  deTabEntry: string;
  deAdd: string;
  deEdit: string;
  deCustomer: string;
  deMobile: string;
  deCustomerPhoto: string;
  deProduct: string;
  deProductPhoto: string;
  deAmount: string;
  deDate: string;
  deSchedule: string;
  deScheduleHint: string;
  deAddInstallment: string;
  deAutoSplit: string;
  deKistiCap: string;
  deAutoSplitBtn: string;
  deUnassigned: string;
  deOverAssigned: string;
  deNote: string;
  dePhotoHint: string;
  deStatusPaid: string;
  deStatusPartial: string;
  deStatusPending: string;
  deNextDue: string;
  deNoSchedule: string;
  deRecordPayment: string;
  deInstallmentPaid: string;
  deKisti: string;
  deNoEntries: string;
  deNoEntriesDesc: string;
  deDeleteConfirm: string;
  deDetails: string;
  deCollected: string;
  deCollectedOf: string;
  deCollectKisti: string;
  dePaidOn: string;
  deOutstanding: string;
  deEntryDate: string;
  deDueOn: string;
  deChange: string;
  deUpload: string;
  deRemove: string;
  dePartialAmount: string;
  deFullRemaining: string;
  // CSV data export
  exportCsvTitle: string;
  exportCsvDesc: string;
  productsCsv: string;
  billsCsv: string;
  csvExported: string;
  cloudStaticTitle: string;
  cloudStaticBody: string;
  accountId: string;
  apiToken: string;
  databaseId: string;
  autoSync: string;
  autoSyncDesc: string;
  autoSyncDone: string;
  autoSyncFailed: string;
  autoSyncFirstNote: string;
  autoSyncLast: string;
  autoSyncPending: string;
  autoSyncRunNow: string;
  autoSyncRunning: string;
  backingUp: string;
  backupNow: string;
  backupToCloud: string;
  clearCredentials: string;
  cloudAutoRestoreDoneToast: string;
  cloudBackup: string;
  cloudBackupDone: string;
  cloudBackupOwner: string;
  cloudDbEmpty: string;
  cloudInfo: string;
  cloudManagedDesc: string;
  cloudManagedTitle: string;
  cloudRestoreDesc: string;
  cloudRestoreDone: string;
  cloudRestoreTitle: string;
  cloudStatusConnected: string;
  cloudStatusNotConnected: string;
  cloudSync: string;
  cloudUseOwnCreds: string;
  connecting: string;
  connectionFailed: string;
  connectionOk: string;
  copy: string;
  copyFailed: string;
  fillAllFields: string;
  invalidAccountIdHint: string;
  invalidDatabaseIdHint: string;
  invalidSetupCode: string;
  lastCloudBackup: string;
  lastSynced: string;
  liveSync: string;
  never: string;
  neverSynced: string;
  restoreDifferentAccountWarn: string;
  restoreFromCloud: string;
  restoring: string;
  rulesHint: string;
  saveTestConnection: string;
  setupCodeConnect: string;
  setupCodeCopied: string;
  setupCodeDesc: string;
  setupCodePasteLabel: string;
  setupCodeTitle: string;
  setupGuide: string;
  syncDone: string;
  syncFailed: string;
  syncing: string;
  tokenSavedHint: string;
  errTokenInvalid: string;
  setupStep1: string;
  setupStep2: string;
  setupStep3: string;
  setupStep4: string;
  setupStep5: string;
  errMissingCreds: string;
  errIdsWrong: string;
  errIdsMalformed: string;
  errRateLimit: string;
  errTimeout: string;
  saved: string;
  // Web Admin Panel entry (Profile screen, browser only)
  adminPanel: string;
  adminPanelDesc: string;
  // Password re-auth + backup-owner safety
  // Fresh-device login guidance (empty local database)
  // Setup Code — one-paste credential transfer across the owner's devices

  // App Lock (native device screen-lock gate — APK only, v2.18.0)
  appLock: string;
  appLockDesc: string;
  appLockUnavailable: string;
  appLockOnToast: string;
  appLockOffToast: string;
  lockTitle: string;
  lockSubtitle: string;
  lockUnlock: string;
  lockPromptTitle: string;
  lockPromptSubtitle: string;
  lockCancelled: string;
  lockFailed: string;
  lockSecured: string;
  lockNow: string;
  lockNowDesc: string;
  lockNowToast: string;
  lockNowFailToast: string;
  // Scanner (v2.57.0 PRD Phase 4)
  scanner: string;
  scannerSubtitle: string;
  scannerCamera: string;
  scannerDevice: string;
  scannerStartCam: string;
  scannerStopCam: string;
  scannerStarting: string;
  scannerCamPerm: string;
  scannerNoCamera: string;
  scannerTorch: string;
  scannerFlipCam: string;
  scannerManual: string;
  scannerManualPh: string;
  scannerFound: string;
  scannerNotFound: string;
  scannerSell: string;
  scannerDetails: string;
  scannerAddWithCode: string;
  scannerAttach: string;
  scannerAttachPh: string;
  scannerAttachBtn: string;
  scannerAttachOk: string;
  scannerSession: string;
  scannerSessionEmpty: string;
  scannerDeviceTest: string;
  scannerDeviceOk: string;
  scannerDeviceHint: string;
  scannerSearching: string;
  barcodeLabel: string;
  barcodeScanBtn: string;
  barcodeScanOk: string;
  // Stock op fields — PRD Phase 5 (v2.58.0)
  supplier: string;
  supplierInvoiceNo: string;
  notesLabel: string;
  reasonLabel: string;
  reasonSale: string;
  reasonDamaged: string;
  reasonLost: string;
  reasonInternalUse: string;
  reasonReturnSupplier: string;
  reasonOther: string;
  nonSaleInfo: string;
  optionalLabel: string;
  referenceLabel: string;
  // Stock adjustments + history filters — PRD Phase 6 (v2.59.0)
  adjustments: string;
  adjustmentsDesc: string;
  adjNewRequest: string;
  adjPending: string;
  adjApproved: string;
  adjRejected: string;
  adjAll: string;
  adjNewQty: string;
  adjCurrentStock: string;
  adjReasonPh: string;
  adjRequestedBy: string;
  adjDecidedBy: string;
  adjEmpty: string;
  adjApproveQ: string;
  adjRejectQ: string;
  adjApproveDesc: string;
  adjRejectDesc: string;
  adjApprove: string;
  adjReject: string;
  adjRequestSent: string;
  adjApprovedMsg: string;
  adjRejectedMsg: string;
  adjDiffLabel: string;
  adjSameQty: string;
  adjCorrection: string;
  adjChangeCol: string;
  adjRequestFor: string;
  statusLabel: string;
  filtersLabel: string;
  dateFrom: string;
  dateTo: string;
  staffLabel: string;
  clearFilters: string;
  printLabel: string;
  csvLabel: string;
  typeLabel: string;
  // v2.60.0 PRD Phase 7 — label generator (Code128/QR + sheet/PDF)
  labels: string;
  labelsDesc: string;
  labelsSearchPh: string;
  labelsBatch: string;
  labelsCopies: string;
  labelsSize: string;
  labelsSizeSmall: string;
  labelsSizeMedium: string;
  labelsSizeLarge: string;
  labelsShowPrice: string;
  labelsShowShop: string;
  labelsPrint: string;
  labelsPdf: string;
  labelsEmpty: string;
  labelsEmptyHint: string;
  labelsNoCode: string;
  labelsGenQr: string;
  labelsAdded: string;
  labelsRemoved: string;
  labelsQrOk: string;
  labelsPrintOk: string;
  labelsPdfOk: string;
  labelsPreparing: string;
  labelsCodeBarcode: string;
  labelsCodeQr: string;
  labelsTotal: string;
  labelsTooMany: string;
  labelsSkipped: string;
  labelsPreview: string;
  labelsPrintFor: string;
  // v2.61.0 PRD Phase 8 — scan-into-invoice + draft/cancel bills
  scanPick: string;
  scanPickShort: string;
  scanPickFound: string;
  scanPickNotFound: string;
  scanPickHint: string;
  scanPickZero: string;
  // v2.62.0 PRD Phase 9 — inventory dashboard + inventory report + product filters
  totalQty: string;
  outOfStock: string;
  stockMovement: string;
  entriesCount: string;
  invReport: string;
  invGrouping: string;
  invDaily: string;
  invWeekly: string;
  invMonthly: string;
  invNet: string;
  invOtherOut: string;
  invPeriod: string;
  invToday: string;
  inv7Days: string;
  inv30Days: string;
  invCustom: string;
  invFrom: string;
  invTo: string;
  brandLabel: string;
  allBrands: string;
  allStock: string;
  allFilter: string;
  inStockStatus: string;
  // v2.64.0 Master PRD Phase 2 — purchase management & goods receiving
  purchaseOrders: string;
  purchaseDesc: string;
  poNew: string;
  poSupplier: string;
  poSupplierPhone: string;
  poExpectedDate: string;
  poNote: string;
  poItems: string;
  poQty: string;
  poUnitCost: string;
  poDraft: string;
  poOrdered: string;
  poPartial: string;
  poReceived: string;
  poCancelled: string;
  poSend: string;
  poCancelOrder: string;
  poReceive: string;
  poReceivedGood: string;
  poDamaged: string;
  poInvoiceNo: string;
  poReceipts: string;
  poExcessWarn: string;
  poOrderedTotal: string;
  poReceivedTotal: string;
  poSaveDraft: string;
  poConfirmReceive: string;
  poNoItems: string;
  poAddProduct: string;
  poLineTotal: string;
  poTotal: string;
  poEdit: string;
  poDelete: string;
  // v2.65.0 Master PRD Phase 3 — label printing management
  labelsTabGenerate: string;
  labelsTabJobs: string;
  ljNew: string;
  ljEmpty: string;
  ljEmptyHint: string;
  ljQty: string;
  ljPrinted: string;
  ljVerified: string;
  ljPrint: string;
  ljReprint: string;
  ljVerify: string;
  ljMarkApplied: string;
  ljApplied: string;
  ljDelete: string;
  ljAll: string;
  ljPending: string;
  ljFromReceiving: string;
  ljManual: string;
  ljPrintOk: string;
  ljVerifyOk: string;
  ljAppliedOk: string;
  ljDeleteOk: string;
  ljAutoLabel: string;
  ljSizeNarrow: string;
  ljSizeSquare: string;
  ljSizeCustom: string;
  ljCustomW: string;
  ljCustomH: string;
  ljCustomMargin: string;
  ljCustomGap: string;
  ljTestPrint: string;
  ljTestOk: string;
  ljSaveAsJob: string;
  ljSaveJobOk: string;
  ljFormat: string;
  // v2.66.0 Master PRD Phase 4 — damaged stock (owner decision R4)
  damagedStock: string;
  damagedDesc: string;
  dmgTotalUnits: string;
  dmgProducts: string;
  dmgValue: string;
  dmgMark: string;
  dmgRestore: string;
  dmgWriteOff: string;
  dmgQtyToMove: string;
  dmgReason: string;
  dmgNote: string;
  dmgConfirmMark: string;
  dmgConfirmRestore: string;
  dmgConfirmWriteOff: string;
  dmgEmpty: string;
  dmgEmptyHint: string;
  dmgMovements: string;
  dmgKindToDamaged: string;
  dmgKindRestore: string;
  dmgKindWriteOff: string;
  dmgKindReceiving: string;
  dmgKindReturnDamaged: string;
  retTitle: string;
  retSub: string;
  retFindBill: string;
  retSearchHint: string;
  retNoBill: string;
  retSelectBill: string;
  retChange: string;
  retCustomer: string;
  retItems: string;
  retReturnQty: string;
  retLeft: string;
  retCondition: string;
  retCondGood: string;
  retCondDamaged: string;
  retCondDefective: string;
  retReason: string;
  retPickUnit: string;
  retModeReturn: string;
  retModeExchange: string;
  retRefundMethod: string;
  retMCash: string;
  retMUpi: string;
  retMCard: string;
  retMDue: string;
  retReplacement: string;
  retPickProduct: string;
  retPrice: string;
  retCredit: string;
  retNewTotal: string;
  retCustomerPays: string;
  retShopRefunds: string;
  retNote: string;
  retConfirm: string;
  retConfirmTitle: string;
  retConfirmReturn: string;
  retConfirmExchange: string;
  retRecent: string;
  retNoRecent: string;
  retOkReturn: string;
  retOkExchange: string;
  retNothing: string;
  retExchangeNeedsProduct: string;
  dmgMarkOk: string;
  dmgRestoreOk: string;
  dmgWriteOffOk: string;
  dmgSelectProduct: string;
  dmgGoodStock: string;
  dmgDamagedLabel: string;
  dmgHistory: string;
  dmgAll: string;
};

const translations: Record<Language, TranslationKeys> = {
  bn: {
    appName: 'PS TELECOM',
    loading: 'লোড হচ্ছে...',
    next: 'পরবর্তী',
    skip: 'এড়িয়ে যান',
    getStarted: 'শুরু করুন',
    selectLanguage: 'ভাষা নির্বাচন করুন',
    selectLanguageDesc: 'আপনার পছন্দের ভাষা নির্বাচন করুন',
    bengali: 'বাংলা',
    english: 'English',
    hindi: 'हिन्दी',
    continue: 'চালিয়ে যান',
    email: 'ইমেইল',
    password: 'পাসওয়ার্ড',
    name: 'নাম',
    shopName: 'দোকানের নাম',
    dashboard: 'ড্যাশবোর্ড',
    totalItems: 'মোট আইটেম',
    lowItems: 'কম স্টক',
    todayTransaction: 'আজকের লেনদেন',
    stockValue: 'স্টক মূল্য',
    categories: 'ক্যাটেগরি',
    addCategory: 'ক্যাটেগরি যোগ',
    searchProducts: 'প্রোডাক্ট খুঁজুন...',
    addProduct: 'প্রোডাক্ট যোগ',
    lowStock: 'কম স্টক',
    stockIn: 'স্টক ইন',
    stockOut: 'স্টক আউট',
    instantSell: 'তাৎক্ষণিক বিক্রয়',
    productName: 'প্রোডাক্টের নাম',
    category: 'ক্যাটেগরি',
    searchOrCreateCategory: 'ক্যাটেগরি লিখুন — নতুন হলে তৈরি হবে',
    createCategory: 'তৈরি করুন',
    categoryCreated: 'নতুন ক্যাটেগরি তৈরি হয়েছে',
    quantity: 'পরিমাণ',
    boxNumber: 'বক্স নম্বর',
    purchasePrice: 'ক্রয় মূল্য',
    sellingPrice: 'বিক্রয় মূল্য',
    save: 'সংরক্ষণ',
    cancel: 'বাতিল',
    products: 'প্রোডাক্ট',
    search: 'খুঁজুন',
    profit: 'লাভ',
    daily: 'দৈনিক',
    monthly: 'মাসিক',
    revenue: 'আয়',
    history: 'ইতিহাস',
    stockInLabel: 'স্টক ইন',
    stockOutLabel: 'স্টক আউট',
    sellLabel: 'বিক্রয়',
    date: 'তারিখ',
    profile: 'প্রোফাইল',
    changeName: 'নাম পরিবর্তন',
    darkMode: 'ডার্ক মোড',
    lightMode: 'লাইট মোড',
    languageChange: 'ভাষা পরিবর্তন',
    reportDownload: 'রিপোর্ট ডাউনলোড',
    backupRestore: 'ব্যাকআপ ও রিস্টোর',
    backup: 'ব্যাকআপ',
    restore: 'রিস্টোর',
    resetAllData: 'সব ডেটা মুছুন',
    reports: 'রিপোর্ট',
    categoryWise: 'ক্যাটেগরি অনুযায়ী',
    dailyReport: 'দৈনিক রিপোর্ট',
    monthlyReport: 'মাসিক রিপোর্ট',
    item: 'আইটেম',
    sale: 'বিক্রয়',
    purchase: 'ক্রয়',
    stockInTitle: 'স্টক ইন',
    stockOutTitle: 'স্টক আউট',
    instantSellTitle: 'তাৎক্ষণিক বিক্রয়',
    enterQuantity: 'পরিমাণ লিখুন',
    price: 'মূল্য',
    confirm: 'নিশ্চিত করুন',
    invoice: 'ইনভয়েস',
    customerName: 'ক্রেতার নাম',
    customerPhone: 'ক্রেতার ফোন',
    lowStockAlert: 'কম স্টক সতর্কতা',
    lowStockMsg: 'কিছু প্রোডাক্টের স্টক কম আছে',
    noData: 'কোনো ডেটা নেই',
    delete: 'মুছুন',
    edit: 'সম্পাদনা',
    areYouSure: 'আপনি কি নিশ্চিত?',
    thisActionCannot: 'এই কাজটি আর পূর্বাবস্থায় ফেরানো যাবে না',
    added: 'যোগ হয়েছে',
    csvDownloaded: 'CSV ডাউনলোড হয়েছে',
    jsonDownloaded: 'JSON ডাউনলোড হয়েছে',
    updated: 'আপডেট হয়েছে',
    deleted: 'মুছে ফেলা হয়েছে',
    success: 'সফল',
    error: 'ত্রুটি',
    rent: 'ভাড়া',
    electricity: 'বিদ্যুৎ',
    transport: 'যাতায়াত',
    food: 'খাবার',
    other: 'অন্যান্য',
    duplicateProduct: 'এই নামের প্রোডাক্ট এই ক্যাটেগরিতে আগেই আছে!',
    billingSettings: 'বিলিং সেটিংস',
    billingSettingsDesc: 'দোকান, GST, সিগনেচার, QR',
    d1SyncTitle: 'ক্লাউড সিঙ্ক (D1)',
    d1SyncDesc: 'ডেটা সব ডিভাইসে অটো সিঙ্ক হয়',
    d1SyncNow: 'এখনই সিঙ্ক করুন',
    d1LastSync: 'সর্বশেষ সিঙ্ক',
    d1Never: 'এখনও হয়নি',
    d1StateSynced: 'আপ টু ডেট ✓',
    d1StateSyncing: 'সিঙ্ক হচ্ছে…',
    d1StateError: 'সিঙ্ক সমস্যা — আবার চাপুন',
    d1StateOffline: 'অফলাইন — নিজে থেকেই চেষ্টা হবে',
    d1SetupTitle: 'ক্লাউড সিঙ্ক সেটআপ',
    d1SetupShort: 'সেটআপ',
    d1CreateTab: 'নতুন সিঙ্ক',
    d1JoinTab: 'ডিভাইস জয়েন',
    d1IdLabel: 'সিঙ্ক আইডি',
    d1PinLabel: 'সিক্রেট পিন',
    d1PinConfirm: 'পিন আবার লিখুন',
    d1Generate: 'নতুন আইডি',
    d1CreateBtn: 'সিঙ্ক শুরু করুন',
    d1JoinBtn: 'যুক্ত হন',
    d1PinHint: 'কমপক্ষে ৬ অক্ষর — এই পিন দিয়েই ডেটা এনক্রিপ্ট হয় ও অন্য ডিভাইস যুক্ত হয়। ভুলে গেলে আর ডেটা মেলানো যাবে না।',
    d1JoinHint: 'প্রথম ডিভাইসে তৈরি করা সিঙ্ক আইডি ও পিন দিন — সব ডেটা এই ডিভাইসেও দেখা যাবে।',
    d1ErrTaken: 'এই সিঙ্ক আইডি আগে থেকেই আছে — অন্যটা দিন',
    d1ErrNotFound: 'এই সিঙ্ক আইডি পাওয়া যায়নি',
    d1ErrWrongPin: 'পিন ভুল',
    d1ErrBadId: 'আইডি কমপক্ষে ৪ অক্ষরের হতে হবে (a-z, 0-9, -)',
    d1ErrBadPin: 'পিন কমপক্ষে ৬ অক্ষরের হতে হবে',
    d1ErrMismatch: 'দুটো পিন মিলছে না',
    d1ErrOffline: 'ইন্টারনেট নেই — পরে আবার চাপুন',
    d1ErrFail: 'সংযোগ ব্যর্থ — আবার চাপুন',
    d1ConnectedToast: 'সিঙ্ক চালু হয়েছে ✓',
    d1DisconnectedToast: 'সিঙ্ক বন্ধ হয়েছে',
    d1NotConnected: 'সিঙ্ক চালু নেই — সেটআপ করতে চাপুন',
    d1Disconnect: 'বন্ধ করুন',
    d1DisconnectConfirm: 'নিশ্চিত?',
    d1EncNote: 'ডেটা পিন দিয়ে এনক্রিপ্টেড — কেউ পড়তে পারবে না',
    transactions: 'লেনদেন',
    expenses: 'খরচ',
    shopAddress: 'দোকানের ঠিকানা',
    shopPhone: 'দোকানের ফোন',
    proprietorName: 'প্রোপ্রাইটরের নাম',
    billSharedWithPdf: 'বিল শেয়ার হয়েছে — WhatsApp-এ PDF সহ যাবে ✓',
    directChatOpened: 'কাস্টমারের WhatsApp-এ PDF সহ চ্যাট খুলেছে — সেন্ড ✓ চাপুন',
    gstNumberLabel: 'GST নম্বর',
    enableGst: 'GST চালু করুন',
    gstRate: 'GST হার (%)',
    defaultDiscount: 'ডিফল্ট ডিস্কাউন্ট (%)',
    upiId: 'UPI আইডি',
    signature: 'সিগনেচার',
    paymentQr: 'পেমেন্ট QR কোড',
    uploadImage: 'ছবি আপলোড করুন',
    removeImage: 'সরান',
    billPrefix: 'বিল প্রিফিক্স',
    thankYouNote: 'ধন্যবাদ নোট',
    termsText: 'শর্তাবলী',
    eBill: 'ই-বিল',
    createEBill: 'ই-বিল তৈরি করুন',
    skipEBill: 'এড়িয়ে যান',
    eBillPromptDesc: 'এই বিক্রয়ের জন্য কি ই-বিল তৈরি করবেন?',
    bills: 'বিলসমূহ',
    transactionsLabel: 'লেনদেন',
    today: 'আজ',
    yesterday: 'গতকাল',
    subtotal: 'সাবটোটাল',
    discount: 'ডিস্কাউন্ট',
    gst: 'GST',
    grandTotal: 'সর্বমোট',
    paidAmount: 'প্রদত্ত',
    dueAmount: 'বাকি',
    paymentMethod: 'পেমেন্ট মাধ্যম',
    cash: 'ক্যাশ',
    upi: 'UPI',
    card: 'কার্ড',
    due: 'বাকি',
    note: 'নোট',
    generateBill: 'বিল তৈরি করুন',
    billSaved: 'বিল সংরক্ষিত হয়েছে',
    viewPdf: 'PDF দেখুন',
    sharePdf: 'PDF শেয়ার',
    whatsappSend: 'WhatsApp-এ পাঠান',
    downloadPdf: 'PDF ডাউনলোড',
    billTemplate: 'বিল টেমপ্লেট',
    billTemplateDesc: 'বিল স্ক্রিনে যে স্টাইল দেখাবে — ৫টার মধ্যে বাছুন',
    tplRoyalGold: 'রয়েল গোল্ড',
    tplRoyalGoldDesc: 'আগের প্রিমিয়াম সোনালি স্টাইল',
    tplRoyalBlue: 'রয়েল ব্লু',
    tplRoyalBlueDesc: 'A4 PDF-এর সাথে মেলা নেভি স্টাইল',
    tplClassicWhite: 'ক্লাসিক হোয়াইট',
    tplClassicWhiteDesc: 'সাদা কাগজ, কালো কালি — পুরনো ধাঁচ',
    tplModernDark: 'মডার্ন ডার্ক',
    tplModernDarkDesc: 'মিনিমাল, আধুনিক ডার্ক লুক',
    tplThermal: 'থার্মাল রিসিট',
    tplThermalDesc: 'ব্লুটুথ থার্মাল প্রিন্টারের আসল লুক',
    thermalWidth: 'থার্মাল কাগজের প্রস্থ',
    thermalWidthDesc: 'আপনার প্রিন্টারের রোল অনুযায়ী বাছুন',
    bluetoothPrint: 'ব্লুটুথ প্রিন্ট',
    selectPrinter: 'প্রিন্টার বাছুন',
    pairedCount: 'টা পেয়ার করা ডিভাইস',
    noPairedPrinter: 'কোনো পেয়ার করা ব্লুটুথ প্রিন্টার পাওয়া যায়নি — আগে ফোনের Bluetooth Settings থেকে প্রিন্টার পেয়ার করুন',
    printing: 'প্রিন্ট হচ্ছে…',
    printSent: 'প্রিন্ট হয়ে গেছে ✓',
    printFailed: 'প্রিন্ট হয়নি',
    printWebHint: 'ব্লুটুথ প্রিন্ট শুধু APK অ্যাপে কাজ করে',
    bluetoothBusy: 'একটা প্রিন্ট চলছে, একটু অপেক্ষা করুন',
    pdfAttachManually: 'PDF ডাউনলোড হয়েছে — WhatsApp চ্যাটে 📎 চেপে ফাইলটা সংযুক্ত করে পাঠান',
    shareOpenInNewTab: 'শেয়ার করতে হলে আগে উপরের ডান কোণের "Open in New Tab" চেপে অ্যাপটা নিজস্ব ট্যাবে খুলুন, তারপর আবার চেষ্টা করুন',
    makeBill: 'ই-বিল করুন',
    deleteBill: 'বিল মুছুন',
    billDeleted: 'বিল মুছে ফেলা হয়েছে',
    viewBill: 'বিল দেখুন',
    soldAmount: 'বিক্রয়',
    dueBook: 'বাকির খাতা',
    dueBookDesc: 'কার কত বাকি — এক জায়গায়',
    // Extra Income (v2.38.0)
    extraIncome: 'এক্সট্রা ইনকাম',
    extraIncomeDesc: 'বাড়তি আয়ের উৎস ও পরিমাণ — সরাসরি প্রফিটে যোগ হবে',
    eiSource: 'আয়ের উৎস',
    eiSourcePh: 'যেমন: রিচার্জ কমিশন, স্ক্র্যাপ বিক্রি',
    eiAmount: 'পরিমাণ (₹)',
    eiDate: 'তারিখ',
    eiNote: 'নোট (ঐচ্ছিক)',
    eiNotePh: 'কোথা থেকে / কার কাছ থেকে',
    eiAdd: 'ইনকাম যোগ করুন',
    eiAdding: 'যোগ করা হচ্ছে…',
    eiToday: 'আজকের এক্সট্রা ইনকাম',
    eiTotal: 'সব সময়ের মোট',
    eiHistory: 'ইনকাম হিস্ট্রি',
    eiEmpty: 'কোনো এক্সট্রা ইনকাম নেই',
    eiEmptyBody: 'উপরের ফর্ম থেকে প্রথম এন্ট্রি যোগ করুন',
    eiAdded: 'ইনকাম যোগ হয়েছে — প্রফিটে যোগ হয়ে গেছে ✅',
    eiDeleted: 'এন্ট্রি মুছে ফেলা হয়েছে',
    eiDelTitle: 'এন্ট্রি মুছে ফেলবেন?',
    eiDelBody: 'এই এন্ট্রির টাকা প্রফিট থেকেও বাদ যাবে।',
    eiProfitHint: 'এখানে বসানো টাকা সরাসরি প্রফিটে যোগ হয়',
    eiInvalid: 'উৎস লিখুন এবং সঠিক পরিমাণ দিন',
    totalDue: 'মোট বাকি',
    dueCustomersLabel: 'গ্রাহক',
    dueBillsLabel: 'বাকি',
    markPaid: 'পরিশোধ হয়েছে',
    markPaidConfirm: 'পুরো বাকি পরিশোধ হিসেবে নেবেন?',
    paymentRecorded: 'পেমেন্ট হয়ে গেছে',
    whatsappRemind: 'রিমাইন্ডার',
    noDues: 'কোনো বাকি নেই 🎉',
    noDuesDesc: 'সব গ্রাহকের হিসাব পরিষ্কার',
    searchDueCustomer: 'নাম বা নম্বর দিয়ে খুঁজুন…',
    dueRemindMsg: 'নমস্কার {name}, আপনার বাকি আছে ₹{amount} ({bills}টি বিল)। অনুগ্রহ করে পরিশোধ করুন। — {shop}',
    deTabBill: 'বিল বাকি',
    deTabEntry: 'বাকি এন্ট্রি',
    deAdd: 'নতুন বাকি',
    deEdit: 'বাকি এডিট',
    deCustomer: 'কাস্টমারের নাম',
    deMobile: 'মোবাইল (ঐচ্ছিক)',
    deCustomerPhoto: 'কাস্টমারের ছবি',
    deProduct: 'প্রোডাক্টের নাম',
    deProductPhoto: 'প্রোডাক্টের ছবি',
    deAmount: 'বাকির পরিমাণ (₹)',
    deDate: 'বাকির তারিখ',
    deSchedule: 'পেমেন্ট শিডিউল (কিস্তি)',
    deScheduleHint: 'কিস্তি ঐচ্ছিক — না দিলে সোজা পরিমাণ হিসেবে থাকবে।',
    deAddInstallment: 'কিস্তি যোগ',
    deAutoSplit: 'মাসিক কিস্তি (₹)',
    deKistiCap: 'কিস্তি বেশি হয়ে যাচ্ছে (সর্বোচ্চ {max}) — মাসিক পরিমাণ বাড়ান।',
    deAutoSplitBtn: 'বানান',
    deUnassigned: 'শিডিউলে বাকি: ₹{amount}',
    deOverAssigned: 'শিডিউল মোটের চেয়ে বেশি: ₹{amount}',
    deNote: 'নোট (ঐচ্ছিক)',
    dePhotoHint: 'JPG/PNG — সিঙ্কের জন্য অটো-কম্প্রেস হবে',
    deStatusPaid: 'পরিশোধিত',
    deStatusPartial: 'আংশিক জমা',
    deStatusPending: 'বাকি আছে',
    deNextDue: 'পরবর্তী কিস্তি',
    deNoSchedule: 'শিডিউল নেই',
    deRecordPayment: 'টাকা জমা নিন',
    deInstallmentPaid: 'কিস্তি জমা হয়েছে',
    deKisti: 'কিস্তি',
    deNoEntries: 'কোনো বাকি এন্ট্রি নেই',
    deNoEntriesDesc: 'ছবি ও কিস্তি সহ নতুন বাকি এন্ট্রি যোগ করুন',
    deDeleteConfirm: 'এই বাকি এন্ট্রি মুছে ফেলবেন? সব ডিভাইস থেকে মুছে যাবে।',
    deDetails: 'বাকির বিস্তারিত',
    deCollected: 'কালেক্ট হয়েছে',
    deCollectedOf: 'জমা',
    deCollectKisti: 'এই কিস্তির টাকা নিন',
    dePaidOn: 'জমা হয়েছে',
    deOutstanding: 'মোট বাকি',
    deEntryDate: 'এন্ট্রির তারিখ',
    deDueOn: 'জমা দেওয়ার তারিখ',
    deChange: 'বদলান',
    deUpload: 'আপলোড',
    deRemove: 'সরান',
    dePartialAmount: 'আংশিক পরিমাণ দিন (বাকি: ₹{amount})',
    deFullRemaining: 'পুরো বাকি (₹{amount}) জমা হিসেবে নেবে?',
    exportCsvTitle: 'ডেটা এক্সপোর্ট (CSV)',
    exportCsvDesc: 'Excel/Gmail-এ খোলা যাবে',
    productsCsv: 'প্রোডাক্ট CSV',
    billsCsv: 'বিল CSV',
    csvExported: 'CSV ডাউনলোড হয়েছে',
    cloudStaticTitle: 'ক্লাউড সিঙ্ক এই মিররে বন্ধ',
    cloudStaticBody: 'এটি অ্যাপের static ওয়েব মিরর (GitHub Pages) — ব্রাউজার থেকে সরাসরি Cloudflare D1 এ সংযোগ সম্ভব নয়। ফোনের APK বা Vercel-এ হোস্ট করা সংস্করণে অটো-সিঙ্ক চলে। এই ব্রাউজারে যা লিখবেন তা এই ডিভাইসেই নিরাপদে থাকবে।',
    setupStep1: 'dash.cloudflare.com এ লগইন করুন',
    setupStep2: 'Workers & Pages → D1 থেকে আপনার ডেটাবেস খুলুন',
    setupStep3: 'Database ID ও Account ID কপি করুন',
    setupStep4: 'My Profile → API Tokens থেকে একটি টোকেন বানান',
    setupStep5: 'টোকেনসহ তিনটি মান এখানে পেস্ট করে সংরক্ষণ করুন',
    accountId: 'অ্যাকাউন্ট আইডি',
    apiToken: 'API টোকেন',
    databaseId: 'ডেটাবেস আইডি',
    autoSync: 'অটো সিঙ্ক',
    autoSyncDesc: 'ব্যাকআপ ও সিঙ্ক ব্যাকগ্রাউন্ডে নিজেই চলে',
    autoSyncDone: 'সিঙ্ক সম্পূর্ণ হয়েছে',
    autoSyncFailed: 'সিঙ্ক ব্যর্থ হয়েছে',
    autoSyncFirstNote: 'প্রথম সিঙ্কে সব ডেটা যায়, এরপর শুধু পরিবর্তন যায়',
    autoSyncLast: 'শেষ সিঙ্ক',
    autoSyncPending: 'পরিবর্তন সিঙ্কের অপেক্ষায়',
    autoSyncRunNow: 'এখনই সিঙ্ক করুন',
    autoSyncRunning: 'সিঙ্ক হচ্ছে…',
    backingUp: 'ব্যাকআপ হচ্ছে…',
    backupNow: 'এখনই ব্যাকআপ',
    backupToCloud: 'ক্লাউডে ব্যাকআপ',
    clearCredentials: 'সংরক্ষিত কী মুছে ফেলুন',
    cloudAutoRestoreDoneToast: 'ক্লাউড থেকে ডেটা ফিরিয়ে আনা হয়েছে',
    cloudBackup: 'ক্লাউড ব্যাকআপ',
    cloudBackupDone: 'ক্লাউড ব্যাকআপ সম্পূর্ণ',
    cloudBackupOwner: 'মালিক',
    cloudDbEmpty: 'ক্লাউড ডেটাবেস খালি',
    cloudInfo: 'আপনার ডেটা এনক্রিপ্ট হয়ে ক্লাউডে যায় — কী ছাড়া কেউ পড়তে পারে না।',
    cloudManagedDesc: 'এই ডিভাইস অ্যাপ-পরিচালিত ক্লাউড সংযোগ ব্যবহার করছে — কিছু পেস্ট করতে হবে না।',
    cloudManagedTitle: 'পরিচালিত সংযোগ',
    cloudRestoreDesc: 'এতে এই ডিভাইসের ডেটা ক্লাউড কপি দিয়ে বদলে যাবে। চালিয়ে যাবেন?',
    cloudRestoreDone: 'রিস্টোর সম্পূর্ণ হয়েছে',
    cloudRestoreTitle: 'ক্লাউড থেকে রিস্টোর',
    cloudStatusConnected: 'সংযুক্ত',
    cloudStatusNotConnected: 'সংযোগ নেই',
    cloudSync: 'ক্লাউড সিঙ্ক',
    cloudUseOwnCreds: 'নিজের কী ব্যবহার করুন',
    connecting: 'সংযোগ হচ্ছে…',
    connectionFailed: 'সংযোগ ব্যর্থ হয়েছে',
    connectionOk: 'সংযোগ ঠিক আছে',
    copy: 'কপি',
    copyFailed: 'কপি করা যায়নি',
    fillAllFields: 'সব ঘর পূরণ করুন',
    invalidAccountIdHint: '৩২ অক্ষরের হেক্স Account ID দিন',
    invalidDatabaseIdHint: 'UUID ফরম্যাটের Database ID দিন',
    invalidSetupCode: 'সেটআপ কোডটি সঠিক নয়',
    lastCloudBackup: 'শেষ ব্যাকআপ',
    lastSynced: 'শেষ সিঙ্ক',
    liveSync: 'লাইভ সিঙ্ক',
    never: 'কখনো হয়নি',
    neverSynced: 'কখনো সিঙ্ক হয়নি',
    restoreDifferentAccountWarn: 'ক্লাউড ব্যাকআপটি {email} অ্যাকাউন্টের — ভিন্ন অ্যাকাউন্টে রিস্টোর করবেন না।',
    restoreFromCloud: 'ক্লাউড থেকে রিস্টোর করুন',
    restoring: 'রিস্টোর হচ্ছে…',
    rulesHint: 'ব্যাকআপ নিয়ম',
    saveTestConnection: 'সংরক্ষণ ও সংযোগ পরীক্ষা',
    setupCodeConnect: 'সেটআপ কোড দিয়ে সংযোগ',
    setupCodeCopied: 'সেটআপ কোড কপি হয়েছে',
    setupCodeDesc: 'একবার কপি-পেস্টেই এই ডিভাইসের ক্লাউড কী অন্য ডিভাইসে চলে যাবে।',
    setupCodePasteLabel: 'সেটআপ কোড পেস্ট করুন',
    setupCodeTitle: 'সেটআপ কোড',
    setupGuide: 'সেটআপ গাইড',
    syncDone: 'সিঙ্ক সম্পূর্ণ',
    syncFailed: 'সিঙ্ক ব্যর্থ',
    syncing: 'সিঙ্ক হচ্ছে…',
    tokenSavedHint: 'টোকেন শুধু এই ডিভাইসেই থাকে',
    errTokenInvalid: 'API টোকেন ভুল বা মেয়াদ শেষ',
    errMissingCreds: 'Account ID, Database ID ও টোকেন — সবই দরকার',
    errIdsWrong: 'Account/Database ID টোকেনের সাথে মেলে না',
    errIdsMalformed: 'আইডির ফরম্যাট ভুল — ড্যাশবোর্ড থেকে আবার কপি করুন',
    errRateLimit: 'অনেক বেশি অনুরোধ — একটু অপেক্ষা করুন',
    errTimeout: 'Cloudflare অনুরোধের সময় শেষ',
    saved: 'সংরক্ষিত হয়েছে',
    adminPanel: 'অ্যাডমিন প্যানেল (ওয়েব)',
    adminPanelDesc: 'ব্রাউজারে আলাদা Vyapar-স্টাইল কনসোল — একই ডেটাবেস',
    // App Lock (v2.18.0)
    appLock: 'অ্যাপ লক',
    appLockDesc: 'অ্যাপ খুলতে ফোনের স্ক্রিন লক লাগবে (ফিঙ্গারপ্রিন্ট/পিন)',
    appLockUnavailable: 'এই ফোনে স্ক্রিন লক সেট করা নেই — আগে ফোনের সেটিংসে স্ক্রিন লক দিন',
    appLockOnToast: 'অ্যাপ লক চালু হয়েছে — এখন থেকে অ্যাপ খুলতে স্ক্রিন লক লাগবে',
    appLockOffToast: 'অ্যাপ লক বন্ধ হয়েছে',
    lockTitle: 'অ্যাপ লক করা আছে',
    lockSubtitle: 'চালিয়ে যেতে ফোনের স্ক্রিন লক দিয়ে নিজেকে যাচাই করুন',
    lockUnlock: 'আনলক করুন',
    lockPromptTitle: 'PS TELECOM আনলক করুন',
    lockPromptSubtitle: 'ফোনের স্ক্রিন লক দিয়ে যাচাই করুন',
    lockCancelled: 'আনলক বাতিল হয়েছে — আবার চেষ্টা করুন',
    lockFailed: 'যাচাই করা যায়নি — আবার চেষ্টা করুন',
    lockSecured: 'এই অ্যাপ আপনার ফোনের স্ক্রিন লক দিয়ে সুরক্ষিত',
    lockNow: 'এখনই লক করুন',
    lockNowDesc: 'অ্যাপ সাথে সাথে লক হবে — স্ক্রিন লক দিয়ে খুলবেন',
    lockNowToast: 'অ্যাপ লক হয়ে গেছে — ফিরে এসে আনলক করুন',
    lockNowFailToast: 'লক করা যায়নি — ফোনে স্ক্রিন লক সেট করুন',
    // Scanner (v2.57.0 PRD Phase 4)
    scanner: 'স্ক্যানার',
    scannerSubtitle: 'প্রোডাক্ট খুঁজতে স্ক্যান করুন',
    scannerCamera: 'ক্যামেরা',
    scannerDevice: 'ডিভাইস',
    scannerStartCam: 'ক্যামেরা চালু করুন',
    scannerStopCam: 'ক্যামেরা বন্ধ করুন',
    scannerStarting: 'ক্যামেরা চালু হচ্ছে…',
    scannerCamPerm: 'ক্যামেরার অনুমতি দরকার — ব্রাউজার সেটিংসে অনুমতি দিন',
    scannerNoCamera: 'কোনো ক্যামেরা পাওয়া যায়নি',
    scannerTorch: 'টর্চ',
    scannerFlipCam: 'ক্যামেরা বদলান',
    scannerManual: 'ম্যানুয়াল এন্ট্রি',
    scannerManualPh: 'কোড লিখুন বা পেস্ট করুন',
    scannerFound: 'প্রোডাক্ট পাওয়া গেছে',
    scannerNotFound: 'প্রোডাক্ট পাওয়া যায়নি',
    scannerSell: 'বিক্রি করুন',
    scannerDetails: 'ডিটেইলস',
    scannerAddWithCode: 'এই কোড দিয়ে প্রোডাক্ট যোগ করুন',
    scannerAttach: 'অন্য কোনো প্রোডাক্টে এই কোড জুড়ুন',
    scannerAttachPh: 'প্রোডাক্টের নাম লিখে খুঁজুন',
    scannerAttachBtn: 'কোড জুড়ুন',
    scannerAttachOk: 'কোড জুড়ে দেওয়া হয়েছে',
    scannerSession: 'এই সেশনের স্ক্যান',
    scannerSessionEmpty: 'এখনো কিছু স্ক্যান হয়নি',
    scannerDeviceTest: 'ডিভাইস টেস্ট',
    scannerDeviceOk: 'স্ক্যানার ডিভাইস কাজ করছে',
    scannerDeviceHint: 'USB/ব্লুটুথ স্ক্যানার কানেক্ট করে এই স্ক্রিনে স্ক্যান করুন — কোড নিজেই ধরা পড়বে',
    scannerSearching: 'খোঁজা হচ্ছে…',
    barcodeLabel: 'বারকোড (স্ক্যান করে দিন)',
    barcodeScanBtn: 'স্ক্যান',
    barcodeScanOk: 'বারকোড যোগ হয়েছে',
    // Stock op fields — PRD Phase 5 (v2.58.0)
    supplier: 'সাপ্লায়ার',
    supplierInvoiceNo: 'সাপ্লায়ার ইনভয়েস নং',
    notesLabel: 'নোট',
    reasonLabel: 'স্টক আউটের কারণ',
    reasonSale: 'বিক্রি',
    reasonDamaged: 'নষ্ট',
    reasonLost: 'হারানো',
    reasonInternalUse: 'নিজের ব্যবহার',
    reasonReturnSupplier: 'সাপ্লায়ারকে ফেরত',
    reasonOther: 'অন্যান্য',
    nonSaleInfo: 'এই এন্ট্রি রেভিনিউ/লাভের হিসাবে যাবে না — শুধু স্টক থেকে কমবে',
    optionalLabel: 'ঐচ্ছিক',
    referenceLabel: 'রেফারেন্স নং',
    // Stock adjustments + history filters — PRD Phase 6 (v2.59.0)
    adjustments: 'অ্যাডজাস্টমেন্ট',
    adjustmentsDesc: 'স্টক ঠিক করার অনুরোধ ও অনুমোদন',
    adjNewRequest: 'নতুন অনুরোধ',
    adjPending: 'অপেক্ষমাণ',
    adjApproved: 'অনুমোদিত',
    adjRejected: 'প্রত্যাখ্যাত',
    adjAll: 'সব',
    adjNewQty: 'নতুন স্টক পরিমাণ',
    adjCurrentStock: 'বর্তমান স্টক',
    adjReasonPh: 'কারণ লিখুন (গোনা ভুল, নষ্ট...)',
    adjRequestedBy: 'অনুরোধকারী',
    adjDecidedBy: 'সিদ্ধান্ত',
    adjEmpty: 'কোনো অ্যাডজাস্টমেন্ট নেই',
    adjApproveQ: 'অনুমোদন করবেন?',
    adjRejectQ: 'প্রত্যাখ্যান করবেন?',
    adjApproveDesc: 'স্টক এখনকার সংখ্যায় ঠিক হবে — ইতিহাসে কারেকশন এন্ট্রি যাবে',
    adjRejectDesc: 'স্টক অপরিবর্তিত থাকবে — অনুরোধ বাতিল হবে',
    adjApprove: 'অনুমোদন',
    adjReject: 'প্রত্যাখ্যান',
    adjRequestSent: 'অ্যাডজাস্টমেন্ট অনুরোধ জমা হয়েছে',
    adjApprovedMsg: 'অনুমোদিত — স্টক আপডেট হয়েছে',
    adjRejectedMsg: 'অনুরোধ প্রত্যাখ্যাত হয়েছে',
    adjDiffLabel: 'পরিবর্তন',
    adjSameQty: 'নতুন পরিমাণ বর্তমান স্টকের সমান — পরিবর্তন দরকার',
    adjCorrection: 'কারেকশন',
    adjChangeCol: 'পূর্ব → নতুন',
    adjRequestFor: 'স্টক অ্যাডজাস্টমেন্ট চান',
    statusLabel: 'স্ট্যাটাস',
    filtersLabel: 'ফিল্টার',
    dateFrom: 'তারিখ থেকে',
    dateTo: 'তারিখ পর্যন্ত',
    staffLabel: 'স্টাফ',
    clearFilters: 'ফিল্টার মুছুন',
    printLabel: 'প্রিন্ট',
    csvLabel: 'CSV',
    typeLabel: 'ধরন',
    labels: 'লেবেল',
    labelsDesc: 'Code128/QR লেবেল — শিট প্রিন্ট ও PDF',
    labelsSearchPh: 'প্রোডাক্ট খুঁজুন (নাম/বক্স/কোড)...',
    labelsBatch: 'ব্যাচ',
    labelsCopies: 'কপি',
    labelsSize: 'লেবেল সাইজ',
    labelsSizeSmall: 'ছোট',
    labelsSizeMedium: 'মাঝারি',
    labelsSizeLarge: 'বড়',
    labelsShowPrice: 'দাম দেখাও',
    labelsShowShop: 'দোকানের নাম',
    labelsPrint: 'শিট প্রিন্ট',
    labelsPdf: 'PDF নামাও',
    labelsEmpty: 'ব্যাচ খালি',
    labelsEmptyHint: 'উপরে সার্চ করে প্রোডাক্ট যোগ করুন',
    labelsNoCode: 'কোড নেই',
    labelsGenQr: 'QR তৈরি করুন',
    labelsAdded: 'ব্যাচে যোগ হয়েছে',
    labelsRemoved: 'ব্যাচ থেকে বাদ',
    labelsQrOk: 'ইন্টার্নাল QR তৈরি ও যুক্ত হয়েছে',
    labelsPrintOk: 'টি লেবেল প্রিন্ট হচ্ছে',
    labelsPdfOk: 'টি লেবেল PDF সেভ হয়েছে',
    labelsPreparing: 'তৈরি হচ্ছে...',
    labelsCodeBarcode: 'বারকোড',
    labelsCodeQr: 'QR কোড',
    labelsTotal: 'মোট লেবেল',
    labelsTooMany: 'সর্বোচ্চ ৬০টি প্রোডাক্ট যোগ করা যায়',
    labelsSkipped: 'টি বাদ গেছে (২০০ লেবেল সীমা)',
    labelsPreview: 'প্রিভিউ',
    labelsPrintFor: 'এই প্রোডাক্টের লেবেল প্রিন্ট করুন',
    // v2.61.0 PRD Phase 8 — scan-into-invoice + draft/cancel bills
    scanPick: 'স্ক্যান করে বাছুন',
    scanPickShort: 'স্ক্যান',
    scanPickFound: 'পাওয়া গেছে',
    scanPickNotFound: 'এই কোডে কোনো প্রোডাক্ট পাওয়া যায়নি',
    scanPickHint: 'স্ক্যানার দিয়ে কোড স্ক্যান করুন — অথবা নিচে হাতে লিখুন',
    scanPickZero: 'স্টক শেষ — তবু যোগ করা হলো, চেকআউটে আবার যাচাই হবে',
    // v2.62.0 PRD Phase 9 — inventory dashboard + inventory report + product filters
    totalQty: 'মোট পরিমাণ',
    outOfStock: 'স্টক শেষ',
    stockMovement: 'আজকের স্টক মুভমেন্ট',
    entriesCount: '{n} টি এন্ট্রি',
    invReport: 'ইনভেন্টরি',
    invGrouping: 'গ্রুপিং',
    invDaily: 'দৈনিক',
    invWeekly: 'সাপ্তাহিক',
    invMonthly: 'মাসিক',
    invNet: 'নেট',
    invOtherOut: 'অন্য আউট',
    invPeriod: 'সময়কাল',
    invToday: 'আজ',
    inv7Days: '৭ দিন',
    inv30Days: '৩০ দিন',
    invCustom: 'কাস্টম',
    invFrom: 'থেকে',
    invTo: 'পর্যন্ত',
    brandLabel: 'ব্র্যান্ড',
    allBrands: 'সব ব্র্যান্ড',
    allStock: 'সব স্টক',
    allFilter: 'সব',
    inStockStatus: 'স্টকে আছে',
    // v2.64.0 Master PRD Phase 2 — ক্রয় ব্যবস্থাপনা ও মাল গ্রহণ
    purchaseOrders: 'ক্রয় অর্ডার',
    purchaseDesc: 'PO তৈরি ও মাল গ্রহণ',
    poNew: 'নতুন ক্রয় অর্ডার',
    poSupplier: 'সাপ্লায়ার',
    poSupplierPhone: 'সাপ্লায়ার ফোন',
    poExpectedDate: 'প্রত্যাশিত ডেলিভারি তারিখ',
    poNote: 'নোট',
    poItems: 'পণ্য তালিকা',
    poQty: 'পরিমাণ',
    poUnitCost: 'ইউনিট দাম',
    poDraft: 'ড্রাফট',
    poOrdered: 'অর্ডারড',
    poPartial: 'আংশিক গৃহীত',
    poReceived: 'গৃহীত',
    poCancelled: 'বাতিল',
    poSend: 'অর্ডার পাঠান',
    poCancelOrder: 'অর্ডার বাতিল করুন',
    poReceive: 'মাল গ্রহণ',
    poReceivedGood: 'ভালো ইউনিট',
    poDamaged: 'ড্যামেজড',
    poInvoiceNo: 'সাপ্লায়ার ইনভয়েস নং',
    poReceipts: 'গ্রহণ সেশন (GRN)',
    poExcessWarn: 'অর্ডারের চেয়ে বেশি গ্রহণ হচ্ছে!',
    poOrderedTotal: 'অর্ডারড',
    poReceivedTotal: 'গৃহীত',
    poSaveDraft: 'ড্রাফট সেভ',
    poConfirmReceive: 'গ্রহণ নিশ্চিত করুন',
    poNoItems: 'কোনো ক্রয় অর্ডার নেই',
    poAddProduct: 'পণ্য যোগ করুন',
    poLineTotal: 'লাইন মোট',
    poTotal: 'মোট',
    poEdit: 'এডিট',
    poDelete: 'ডিলিট',
    // v2.65.0 Master PRD Phase 3 — লেবেল প্রিন্টিং ব্যবস্থাপনা
    labelsTabGenerate: 'লেবেল তৈরি',
    labelsTabJobs: 'প্রিন্ট জব',
    ljNew: 'নতুন জব',
    ljEmpty: 'কোনো লেবেল জব নেই',
    ljEmptyHint: 'গ্রহণ করা মাল থেকে অটো জব তৈরি হয়, অথবা জেনারেটর থেকে সেভ করুন',
    ljQty: 'লেবেল',
    ljPrinted: 'প্রিন্ট',
    ljVerified: 'ভেরিফাই',
    ljPrint: 'প্রিন্ট',
    ljReprint: 'রি-প্রিন্ট',
    ljVerify: 'ভেরিফাই করুন',
    ljMarkApplied: 'লাগানো হিসেবে চিহ্নিত',
    ljApplied: 'লাগানো',
    ljDelete: 'ডিলিট',
    ljAll: 'সব',
    ljPending: 'অপেক্ষমাণ',
    ljFromReceiving: 'গ্রহণ থেকে',
    ljManual: 'ম্যানুয়াল',
    ljPrintOk: 'লেবেল প্রিন্ট হয়েছে',
    ljVerifyOk: 'ভেরিফাই হয়েছে',
    ljAppliedOk: 'লাগানো হিসেবে চিহ্নিত হয়েছে',
    ljDeleteOk: 'জব ডিলিট হয়েছে',
    ljAutoLabel: 'প্রতিটি গৃহীত লাইনের জন্য লেবেল জব তৈরি হবে',
    ljSizeNarrow: 'ন্যারো',
    ljSizeSquare: 'স্কয়ার',
    ljSizeCustom: 'কাস্টম',
    ljCustomW: 'প্রস্থ mm',
    ljCustomH: 'উচ্চতা mm',
    ljCustomMargin: 'মার্জিন mm',
    ljCustomGap: 'গ্যাপ mm',
    ljTestPrint: 'টেস্ট প্রিন্ট',
    ljTestOk: 'টেস্ট লেবেল তৈরি হয়েছে',
    ljSaveAsJob: 'জব সেভ করুন',
    ljSaveJobOk: 'লেবেল জব সেভ হয়েছে',
    ljFormat: 'ফরম্যাট',
    // v2.66.0 Master PRD Phase 4 — damaged stock
    damagedStock: 'নষ্ট স্টক',
    damagedDesc: 'নষ্ট পণ্য ট্র্যাক ও ম্যানেজ করুন',
    dmgTotalUnits: 'নষ্ট ইউনিট',
    dmgProducts: 'পণ্য',
    dmgValue: 'নষ্ট মূল্য',
    dmgMark: 'নষ্ট চিহ্নিত করুন',
    dmgRestore: 'স্টকে ফেরত',
    dmgWriteOff: 'বাতিল (রাইট-অফ)',
    dmgQtyToMove: 'কত ইউনিট?',
    dmgReason: 'কারণ',
    dmgNote: 'নোট',
    dmgConfirmMark: 'নিশ্চিত করুন — ইউনিটগুলো নষ্ট হিসেবে চিহ্নিত হবে (বিক্রিতে আসবে না, ট্র্যাকে থাকবে)',
    dmgConfirmRestore: 'নিশ্চিত করুন — ইউনিটগুলো বিক্রয়যোগ্য স্টকে ফেরত যাবে',
    dmgConfirmWriteOff: 'নিশ্চিত করুন — ইউনিটগুলো সম্পূর্ণ বাতিল হবে',
    dmgEmpty: 'কোনো নষ্ট স্টক নেই',
    dmgEmptyHint: 'গ্রহণ বা চিহ্নিত করার সময় নষ্ট ইউনিট এখানে দেখা যাবে',
    dmgMovements: 'সাম্প্রতিক মুভমেন্ট',
    dmgKindToDamaged: 'নষ্ট চিহ্নিত',
    dmgKindRestore: 'স্টকে ফেরত',
    dmgKindWriteOff: 'বাতিল',
    dmgKindReceiving: 'গ্রহণে নষ্ট',
    dmgKindReturnDamaged: 'রিটার্নে নষ্ট',
    retTitle: 'রিটার্ন ও এক্সচেঞ্জ',
    retSub: 'মূল ইনভয়েস ধরে প্রতি-আইটেম রিটার্ন / এক্সচেঞ্জ',
    retFindBill: 'ইনভয়েস খুঁজুন',
    retSearchHint: 'বিল নম্বর / মোবাইল / নাম',
    retNoBill: 'কোনো কনফার্মড বিল পাওয়া যায়নি',
    retSelectBill: 'রিটার্নের জন্য বিল বাছুন',
    retChange: 'বদলান',
    retCustomer: 'কাস্টমার',
    retItems: 'আইটেম',
    retReturnQty: 'ফেরত পরিমাণ',
    retLeft: 'বাকি',
    retCondition: 'অবস্থা',
    retCondGood: 'ভালো',
    retCondDamaged: 'নষ্ট',
    retCondDefective: 'ডিফেক্টিভ',
    retReason: 'কারণ (ঐচ্ছিক)',
    retPickUnit: 'IMEI বাছুন',
    retModeReturn: 'রিটার্ন',
    retModeExchange: 'এক্সচেঞ্জ',
    retRefundMethod: 'রিফান্ড পদ্ধতি',
    retMCash: 'নগদ',
    retMUpi: 'UPI',
    retMCard: 'কার্ড',
    retMDue: 'বাকি কাটবে',
    retReplacement: 'বিনিময়ে নতুন পণ্য',
    retPickProduct: 'পণ্য বাছুন',
    retPrice: 'দাম',
    retCredit: 'রিটার্ন ক্রেডিট',
    retNewTotal: 'নতুন পণ্যের মান',
    retCustomerPays: 'কাস্টমার দেবে',
    retShopRefunds: 'দোকান ফেরত দেবে',
    retNote: 'নোট (ঐচ্ছিক)',
    retConfirm: 'নিশ্চিত করুন',
    retConfirmTitle: 'রিটার্ন বুক করবেন?',
    retConfirmReturn: 'ক্রেডিট নোট + লেজার রো তৈরি হবে — ইতিহাস কখনো মুছে না যায়',
    retConfirmExchange: 'এক্সচেঞ্জ বিল + ক্রেডিট নোট তৈরি হবে — পার্থক্য হিসাব হবে',
    retRecent: 'সাম্প্রতিক রিটার্ন',
    retNoRecent: 'এখনো কোনো রিটার্ন হয়নি',
    retOkReturn: 'রিটার্ন বুক হয়েছে',
    retOkExchange: 'এক্সচেঞ্জ বুক হয়েছে',
    retNothing: 'কোনো লাইনে ফেরত পরিমাণ দিন',
    retExchangeNeedsProduct: 'পার্থক্য বেশি হলে বিনিময় পণ্যের দাম/পরিমাণ ঠিক করুন',
    dmgMarkOk: 'নষ্ট স্টকে যোগ হয়েছে',
    dmgRestoreOk: 'স্টকে ফেরত এসেছে',
    dmgWriteOffOk: 'বাতিল হয়েছে',
    dmgSelectProduct: 'পণ্য নির্বাচন করুন',
    dmgGoodStock: 'ভালো স্টক',
    dmgDamagedLabel: 'নষ্ট',
    dmgHistory: 'নষ্ট স্টক ইতিহাস',
    dmgAll: 'সব',
  },
  en: {
    appName: 'PS TELECOM',
    loading: 'Loading...',
    next: 'Next',
    skip: 'Skip',
    getStarted: 'Get Started',
    selectLanguage: 'Select Language',
    selectLanguageDesc: 'Choose your preferred language',
    bengali: 'বাংলা',
    english: 'English',
    hindi: 'हिन्दी',
    continue: 'Continue',
    email: 'Email',
    password: 'Password',
    name: 'Name',
    shopName: 'Shop Name',
    dashboard: 'Dashboard',
    totalItems: 'Total Items',
    lowItems: 'Low Stock',
    todayTransaction: "Today's Transactions",
    stockValue: 'Stock Value',
    categories: 'Categories',
    addCategory: 'Add Category',
    searchProducts: 'Search products...',
    addProduct: 'Add Product',
    lowStock: 'Low Stock',
    stockIn: 'Stock In',
    stockOut: 'Stock Out',
    instantSell: 'Instant Sell',
    productName: 'Product Name',
    category: 'Category',
    searchOrCreateCategory: 'Type a category — new ones are created automatically',
    createCategory: 'Create',
    categoryCreated: 'New category created',
    quantity: 'Quantity',
    boxNumber: 'Box Number',
    purchasePrice: 'Purchase Price',
    sellingPrice: 'Selling Price',
    save: 'Save',
    cancel: 'Cancel',
    products: 'Products',
    search: 'Search',
    profit: 'Profit',
    daily: 'Daily',
    monthly: 'Monthly',
    revenue: 'Revenue',
    history: 'History',
    stockInLabel: 'Stock In',
    stockOutLabel: 'Stock Out',
    sellLabel: 'Sale',
    date: 'Date',
    profile: 'Profile',
    changeName: 'Change Name',
    darkMode: 'Dark Mode',
    lightMode: 'Light Mode',
    languageChange: 'Change Language',
    reportDownload: 'Report Download',
    backupRestore: 'Backup & Restore',
    backup: 'Backup',
    restore: 'Restore',
    resetAllData: 'Reset All Data',
    reports: 'Reports',
    categoryWise: 'Category-wise',
    dailyReport: 'Daily Report',
    monthlyReport: 'Monthly Report',
    item: 'Item',
    sale: 'Sale',
    purchase: 'Purchase',
    stockInTitle: 'Stock In',
    stockOutTitle: 'Stock Out',
    instantSellTitle: 'Instant Sell',
    enterQuantity: 'Enter quantity',
    price: 'Price',
    confirm: 'Confirm',
    invoice: 'Invoice',
    customerName: 'Customer Name',
    customerPhone: 'Customer Phone',
    lowStockAlert: 'Low Stock Alert',
    lowStockMsg: 'Some products are running low on stock',
    noData: 'No data found',
    delete: 'Delete',
    edit: 'Edit',
    areYouSure: 'Are you sure?',
    thisActionCannot: 'This action cannot be undone',
    added: 'Added successfully',
    csvDownloaded: 'CSV downloaded successfully',
    jsonDownloaded: 'JSON downloaded successfully',
    updated: 'Updated successfully',
    deleted: 'Deleted successfully',
    success: 'Success',
    error: 'Error',
    rent: 'Rent',
    electricity: 'Electricity',
    transport: 'Transport',
    food: 'Food',
    other: 'Other',
    duplicateProduct: 'A product with this name already exists in this category!',
    billingSettings: 'Billing Settings',
    billingSettingsDesc: 'Shop, GST, signature, QR',
    d1SyncTitle: 'Cloud Sync (D1)',
    d1SyncDesc: 'Data syncs across all your devices',
    d1SyncNow: 'Sync now',
    d1LastSync: 'Last sync',
    d1Never: 'Never',
    d1StateSynced: 'Up to date ✓',
    d1StateSyncing: 'Syncing…',
    d1StateError: 'Sync error — tap to retry',
    d1StateOffline: 'Offline — will retry automatically',
    d1SetupTitle: 'Cloud Sync Setup',
    d1SetupShort: 'Set up',
    d1CreateTab: 'New sync',
    d1JoinTab: 'Join device',
    d1IdLabel: 'Sync ID',
    d1PinLabel: 'Secret PIN',
    d1PinConfirm: 'Confirm PIN',
    d1Generate: 'New ID',
    d1CreateBtn: 'Start sync',
    d1JoinBtn: 'Join',
    d1PinHint: 'At least 6 characters — this PIN encrypts your data and links other devices. If forgotten, data cannot be re-linked.',
    d1JoinHint: 'Enter the Sync ID & PIN created on the first device — all its data will appear here too.',
    d1ErrTaken: 'This Sync ID already exists — pick another',
    d1ErrNotFound: 'Sync ID not found',
    d1ErrWrongPin: 'Wrong PIN',
    d1ErrBadId: 'ID must be at least 4 characters (a-z, 0-9, -)',
    d1ErrBadPin: 'PIN must be at least 6 characters',
    d1ErrMismatch: 'PINs do not match',
    d1ErrOffline: 'No internet — try again later',
    d1ErrFail: 'Connection failed — try again',
    d1ConnectedToast: 'Sync connected ✓',
    d1DisconnectedToast: 'Sync disconnected',
    d1NotConnected: 'Sync off — tap to set up',
    d1Disconnect: 'Disconnect',
    d1DisconnectConfirm: 'Sure?',
    d1EncNote: 'Data is PIN-encrypted — nobody can read it',
    transactions: 'Transactions',
    expenses: 'Expenses',
    shopAddress: 'Shop Address',
    shopPhone: 'Shop Phone',
    proprietorName: 'Proprietor Name',
    billSharedWithPdf: 'Bill shared — PDF goes with it on WhatsApp ✓',
    directChatOpened: "Customer's WhatsApp chat opened with the PDF — tap Send ✓",
    gstNumberLabel: 'GST Number',
    enableGst: 'Enable GST',
    gstRate: 'GST Rate (%)',
    defaultDiscount: 'Default Discount (%)',
    upiId: 'UPI ID',
    signature: 'Signature',
    paymentQr: 'Payment QR Code',
    uploadImage: 'Upload image',
    removeImage: 'Remove',
    billPrefix: 'Bill Prefix',
    thankYouNote: 'Thank-you Note',
    termsText: 'Terms & Conditions',
    eBill: 'e-Bill',
    createEBill: 'Create e-Bill',
    skipEBill: 'Skip',
    eBillPromptDesc: 'Do you want to create an e-Bill for this sale?',
    bills: 'Bills',
    transactionsLabel: 'Transactions',
    today: 'Today',
    yesterday: 'Yesterday',
    subtotal: 'Subtotal',
    discount: 'Discount',
    gst: 'GST',
    grandTotal: 'Grand Total',
    paidAmount: 'Paid',
    dueAmount: 'Due',
    paymentMethod: 'Payment Method',
    cash: 'Cash',
    upi: 'UPI',
    card: 'Card',
    due: 'Due',
    note: 'Note',
    generateBill: 'Generate Bill',
    billSaved: 'Bill saved successfully',
    viewPdf: 'View PDF',
    sharePdf: 'Share PDF',
    whatsappSend: 'Send on WhatsApp',
    downloadPdf: 'Download PDF',
    billTemplate: 'Bill Template',
    billTemplateDesc: 'Pick the receipt style shown on the bill screen',
    tplRoyalGold: 'Royal Gold',
    tplRoyalGoldDesc: 'The original premium gold style',
    tplRoyalBlue: 'Royal Blue',
    tplRoyalBlueDesc: 'Navy style matching the A4 PDF',
    tplClassicWhite: 'Classic White',
    tplClassicWhiteDesc: 'White paper, black ink — traditional',
    tplModernDark: 'Modern Dark',
    tplModernDarkDesc: 'Minimal, modern dark look',
    tplThermal: 'Thermal Receipt',
    tplThermalDesc: 'Real Bluetooth thermal printer look',
    thermalWidth: 'Thermal paper width',
    thermalWidthDesc: 'Choose per your printer roll',
    bluetoothPrint: 'Bluetooth Print',
    selectPrinter: 'Select printer',
    pairedCount: 'paired device(s)',
    noPairedPrinter: 'No paired Bluetooth printer found — pair your printer in the phone Bluetooth settings first',
    printing: 'Printing…',
    printSent: 'Printed ✓',
    printFailed: 'Print failed',
    printWebHint: 'Bluetooth print works in the APK app only',
    bluetoothBusy: 'A print is already running — please wait',
    pdfAttachManually: 'PDF downloaded — open the WhatsApp chat and attach the file with 📎',
    shareOpenInNewTab: 'To share, first tap "Open in New Tab" (top-right) so the app opens in its own tab, then try again',
    makeBill: 'Make e-Bill',
    deleteBill: 'Delete Bill',
    billDeleted: 'Bill deleted',
    viewBill: 'View Bill',
    soldAmount: 'Sales',
    dueBook: 'Due Book',
    dueBookDesc: 'Who owes what — all in one place',
    // Extra Income (v2.38.0)
    extraIncome: 'Extra Income',
    extraIncomeDesc: 'Record extra income — added straight to profit',
    eiSource: 'Income source',
    eiSourcePh: 'e.g. recharge commission, scrap sale',
    eiAmount: 'Amount (₹)',
    eiDate: 'Date',
    eiNote: 'Note (optional)',
    eiNotePh: 'where / from whom',
    eiAdd: 'Add income',
    eiAdding: 'Adding…',
    eiToday: "Today's extra income",
    eiTotal: 'All-time total',
    eiHistory: 'Income history',
    eiEmpty: 'No extra income yet',
    eiEmptyBody: 'Add your first entry using the form above',
    eiAdded: 'Income added — counted in profit ✅',
    eiDeleted: 'Entry deleted',
    eiDelTitle: 'Delete this entry?',
    eiDelBody: 'Its amount will be removed from profit too.',
    eiProfitHint: 'Amounts here add directly to your profit',
    eiInvalid: 'Enter a source and a valid amount',
    totalDue: 'Total Due',
    dueCustomersLabel: 'Customers',
    dueBillsLabel: 'Dues',
    markPaid: 'Mark Paid',
    markPaidConfirm: 'Record the FULL due as paid?',
    paymentRecorded: 'Payment recorded',
    whatsappRemind: 'Remind',
    noDues: 'No dues 🎉',
    noDuesDesc: 'Every customer is fully settled',
    searchDueCustomer: 'Search name or number…',
    dueRemindMsg: 'Hello {name}, you have ₹{amount} due ({bills} bills) at {shop}. Kindly pay at your earliest convenience.',
    deTabBill: 'Bill Dues',
    deTabEntry: 'Due Entry',
    deAdd: 'New Due',
    deEdit: 'Edit Due',
    deCustomer: 'Customer name',
    deMobile: 'Mobile (optional)',
    deCustomerPhoto: 'Customer photo',
    deProduct: 'Product name',
    deProductPhoto: 'Product photo',
    deAmount: 'Due amount (₹)',
    deDate: 'Due date',
    deSchedule: 'Payment schedule (installments)',
    deScheduleHint: 'Optional — leave empty for a plain amount with no plan.',
    deAddInstallment: 'Add installment',
    deAutoSplit: 'Monthly amount (₹)',
    deKistiCap: 'Too many installments (max {max}) — raise the monthly amount.',
    deAutoSplitBtn: 'Create',
    deUnassigned: 'Not in schedule: ₹{amount}',
    deOverAssigned: 'Schedule exceeds total: ₹{amount}',
    deNote: 'Note (optional)',
    dePhotoHint: 'JPG/PNG — auto-compressed for sync',
    deStatusPaid: 'Paid',
    deStatusPartial: 'Partially paid',
    deStatusPending: 'Pending',
    deNextDue: 'Next installment',
    deNoSchedule: 'No schedule',
    deRecordPayment: 'Record payment',
    deInstallmentPaid: 'Installment collected',
    deKisti: 'Installment',
    deNoEntries: 'No due entries yet',
    deNoEntriesDesc: 'Add one with customer & product photos',
    deDeleteConfirm: 'Delete this due entry? It will be removed from all devices.',
    deDetails: 'Due details',
    deCollected: 'Collected',
    deCollectedOf: 'collected',
    deCollectKisti: 'Collect this installment',
    dePaidOn: 'collected on',
    deOutstanding: 'Outstanding',
    deEntryDate: 'Entry date',
    deDueOn: 'Due on',
    deChange: 'Change',
    deUpload: 'Upload',
    deRemove: 'Remove',
    dePartialAmount: 'Enter a partial amount (due: ₹{amount})',
    deFullRemaining: 'Record the full due (₹{amount}) as paid?',
    exportCsvTitle: 'Data Export (CSV)',
    exportCsvDesc: 'Opens in Excel / Google Sheets',
    productsCsv: 'Products CSV',
    billsCsv: 'Bills CSV',
    csvExported: 'CSV downloaded',
    cloudStaticTitle: 'Cloud sync is off on this mirror',
    cloudStaticBody: 'This is the static web mirror (GitHub Pages) — browsers cannot reach Cloudflare D1 directly from here. Auto-sync runs on the phone APK or a server-hosted build (Vercel/Workers). Anything you enter here stays safely in this browser.',
    setupStep1: 'Log in at dash.cloudflare.com',
    setupStep2: 'Open your database under Workers & Pages → D1',
    setupStep3: 'Copy the Database ID and Account ID',
    setupStep4: 'Create an API token under My Profile → API Tokens',
    setupStep5: 'Paste all three values with the token and Save',
    accountId: 'Account ID',
    apiToken: 'API Token',
    databaseId: 'Database ID',
    autoSync: 'Auto Sync',
    autoSyncDesc: 'Backup and sync run automatically in the background',
    autoSyncDone: 'Sync complete',
    autoSyncFailed: 'Sync failed',
    autoSyncFirstNote: 'The first sync uploads everything, after that only changes',
    autoSyncLast: 'Last sync',
    autoSyncPending: 'Changes waiting to sync',
    autoSyncRunNow: 'Sync now',
    autoSyncRunning: 'Syncing…',
    backingUp: 'Backing up…',
    backupNow: 'Backup now',
    backupToCloud: 'Backup to Cloud',
    clearCredentials: 'Clear saved credentials',
    cloudAutoRestoreDoneToast: 'Data restored from the cloud',
    cloudBackup: 'Cloud Backup',
    cloudBackupDone: 'Cloud backup complete',
    cloudBackupOwner: 'Owner',
    cloudDbEmpty: 'Cloud database is empty',
    cloudInfo: 'Your data is encrypted before it reaches the cloud — nobody can read it without the key.',
    cloudManagedDesc: 'This device uses the app-managed cloud connection — nothing to paste.',
    cloudManagedTitle: 'Managed connection',
    cloudRestoreDesc: 'This will REPLACE the data on this device with the cloud copy. Continue?',
    cloudRestoreDone: 'Restore complete',
    cloudRestoreTitle: 'Restore from cloud',
    cloudStatusConnected: 'Connected',
    cloudStatusNotConnected: 'Not connected',
    cloudSync: 'Cloud Sync',
    cloudUseOwnCreds: 'Use my own keys',
    connecting: 'Connecting…',
    connectionFailed: 'Connection failed',
    connectionOk: 'Connection OK',
    copy: 'Copy',
    copyFailed: 'Copy failed',
    fillAllFields: 'Fill in all fields',
    invalidAccountIdHint: 'Enter the 32-character hex Account ID',
    invalidDatabaseIdHint: 'Enter the UUID-format Database ID',
    invalidSetupCode: 'Invalid setup code',
    lastCloudBackup: 'Last backup',
    lastSynced: 'Last synced',
    liveSync: 'Live sync',
    never: 'Never',
    neverSynced: 'Never synced',
    restoreDifferentAccountWarn: 'The cloud backup belongs to {email} — do not restore it into a different account.',
    restoreFromCloud: 'Restore from Cloud',
    restoring: 'Restoring…',
    rulesHint: 'Backup rules',
    saveTestConnection: 'Save & Test Connection',
    setupCodeConnect: 'Connect with Setup Code',
    setupCodeCopied: 'Setup code copied',
    setupCodeDesc: 'One copy-paste carries this device cloud keys to your other device.',
    setupCodePasteLabel: 'Paste setup code',
    setupCodeTitle: 'Setup Code',
    setupGuide: 'Setup guide',
    syncDone: 'Sync complete',
    syncFailed: 'Sync failed',
    syncing: 'Syncing…',
    tokenSavedHint: 'The token stays on this device only',
    errTokenInvalid: 'The API token is invalid or expired',
    errMissingCreds: 'Account ID, Database ID and token are all required',
    errIdsWrong: 'The Account/Database ID does not match the token',
    errIdsMalformed: 'The ID format is wrong — copy them again from the dashboard',
    errRateLimit: 'Too many requests — wait a moment',
    errTimeout: 'The Cloudflare request timed out',
    saved: 'Saved successfully',
    adminPanel: 'Admin Panel (Web)',
    adminPanelDesc: 'Separate Vyapar-style console in the browser — same database',
    // App Lock (v2.18.0)
    appLock: 'App Lock',
    appLockDesc: 'Opening the app needs your phone screen lock (fingerprint / PIN)',
    appLockUnavailable: 'No screen lock is set on this phone — set one in phone Settings first',
    appLockOnToast: 'App Lock on — the phone screen lock will be asked when opening the app',
    appLockOffToast: 'App Lock off',
    lockTitle: 'App is locked',
    lockSubtitle: 'Verify with your phone screen lock to continue',
    lockUnlock: 'Unlock',
    lockPromptTitle: 'Unlock PS TELECOM',
    lockPromptSubtitle: 'Verify with your phone screen lock',
    lockCancelled: 'Unlock cancelled — tap Unlock to try again',
    lockFailed: 'Could not verify — try again',
    lockSecured: 'This app is protected by your phone screen lock',
    lockNow: 'Lock Now',
    lockNowDesc: 'Lock the app instantly — unlock with your screen lock',
    lockNowToast: 'App locked — unlock when you return',
    lockNowFailToast: 'Could not lock — set up a screen lock on this phone first',
    // Scanner (v2.57.0 PRD Phase 4)
    scanner: 'Scanner',
    scannerSubtitle: 'Scan a barcode to find a product',
    scannerCamera: 'Camera',
    scannerDevice: 'Device',
    scannerStartCam: 'Start Camera',
    scannerStopCam: 'Stop Camera',
    scannerStarting: 'Starting camera…',
    scannerCamPerm: 'Camera permission needed — allow it in browser settings',
    scannerNoCamera: 'No camera found',
    scannerTorch: 'Torch',
    scannerFlipCam: 'Switch camera',
    scannerManual: 'Manual entry',
    scannerManualPh: 'Type or paste a code',
    scannerFound: 'Product found',
    scannerNotFound: 'Product not found',
    scannerSell: 'Sell',
    scannerDetails: 'Details',
    scannerAddWithCode: 'Add product with this code',
    scannerAttach: 'Attach this code to a product',
    scannerAttachPh: 'Search product by name',
    scannerAttachBtn: 'Attach code',
    scannerAttachOk: 'Code attached',
    scannerSession: 'This session\u2019s scans',
    scannerSessionEmpty: 'Nothing scanned yet',
    scannerDeviceTest: 'Device test',
    scannerDeviceOk: 'Scanner device is working',
    scannerDeviceHint: 'Connect a USB/Bluetooth scanner and scan on this screen — the code is detected automatically',
    scannerSearching: 'Looking up…',
    barcodeLabel: 'Barcode (scan it in)',
    barcodeScanBtn: 'Scan',
    barcodeScanOk: 'Barcode filled',
    // Stock op fields — PRD Phase 5 (v2.58.0)
    supplier: 'Supplier',
    supplierInvoiceNo: 'Supplier Invoice No',
    notesLabel: 'Note',
    reasonLabel: 'Stock Out Reason',
    reasonSale: 'Sale',
    reasonDamaged: 'Damaged',
    reasonLost: 'Lost',
    reasonInternalUse: 'Internal Use',
    reasonReturnSupplier: 'Return to Supplier',
    reasonOther: 'Other',
    nonSaleInfo: 'This entry is excluded from revenue & profit — stock decreases only',
    optionalLabel: 'optional',
    referenceLabel: 'Reference No',
    // Stock adjustments + history filters — PRD Phase 6 (v2.59.0)
    adjustments: 'Adjustments',
    adjustmentsDesc: 'Stock correction requests & approvals',
    adjNewRequest: 'New Request',
    adjPending: 'Pending',
    adjApproved: 'Approved',
    adjRejected: 'Rejected',
    adjAll: 'All',
    adjNewQty: 'New stock quantity',
    adjCurrentStock: 'Current stock',
    adjReasonPh: 'Reason (count mismatch, damaged...)',
    adjRequestedBy: 'Requested by',
    adjDecidedBy: 'Decided by',
    adjEmpty: 'No adjustments yet',
    adjApproveQ: 'Approve adjustment?',
    adjRejectQ: 'Reject adjustment?',
    adjApproveDesc: 'Stock will be corrected and a correction entry goes to history',
    adjRejectDesc: 'Stock stays unchanged — request marked rejected',
    adjApprove: 'Approve',
    adjReject: 'Reject',
    adjRequestSent: 'Adjustment request submitted',
    adjApprovedMsg: 'Approved — stock updated',
    adjRejectedMsg: 'Request rejected',
    adjDiffLabel: 'Change',
    adjSameQty: 'New quantity equals current stock — nothing to adjust',
    adjCorrection: 'Correction',
    adjChangeCol: 'Prev → New',
    adjRequestFor: 'Request Stock Adjustment',
    statusLabel: 'Status',
    filtersLabel: 'Filters',
    dateFrom: 'From date',
    dateTo: 'To date',
    staffLabel: 'Staff',
    clearFilters: 'Clear filters',
    printLabel: 'Print',
    csvLabel: 'CSV',
    typeLabel: 'Type',
    labels: 'Labels',
    labelsDesc: 'Code128/QR labels — sheet print & PDF',
    labelsSearchPh: 'Search product (name/box/code)...',
    labelsBatch: 'Batch',
    labelsCopies: 'Copies',
    labelsSize: 'Label size',
    labelsSizeSmall: 'Small',
    labelsSizeMedium: 'Medium',
    labelsSizeLarge: 'Large',
    labelsShowPrice: 'Show price',
    labelsShowShop: 'Shop name',
    labelsPrint: 'Print sheet',
    labelsPdf: 'Download PDF',
    labelsEmpty: 'Batch is empty',
    labelsEmptyHint: 'Search above and add products to the batch',
    labelsNoCode: 'No code',
    labelsGenQr: 'Generate QR',
    labelsAdded: 'Added to batch',
    labelsRemoved: 'Removed from batch',
    labelsQrOk: 'Internal QR generated & attached',
    labelsPrintOk: ' labels printing',
    labelsPdfOk: ' labels saved as PDF',
    labelsPreparing: 'Preparing...',
    labelsCodeBarcode: 'Barcode',
    labelsCodeQr: 'QR code',
    labelsTotal: 'Total labels',
    labelsTooMany: 'Maximum 60 products can be batched',
    labelsSkipped: ' skipped (200 label limit)',
    labelsPreview: 'Preview',
    labelsPrintFor: 'Print label for this product',
    // v2.61.0 PRD Phase 8 — scan-into-invoice + draft/cancel bills
    scanPick: 'Scan to pick',
    scanPickShort: 'Scan',
    scanPickFound: 'Found',
    scanPickNotFound: 'No product found for this code',
    scanPickHint: 'Scan a code with the scanner — or type it below',
    scanPickZero: 'Out of stock — added anyway, checkout will re-validate',
    // v2.62.0 PRD Phase 9 — inventory dashboard + inventory report + product filters
    totalQty: 'Total Qty',
    outOfStock: 'Out of Stock',
    stockMovement: "Today's Stock Movement",
    entriesCount: '{n} entries',
    invReport: 'Inventory',
    invGrouping: 'Grouping',
    invDaily: 'Daily',
    invWeekly: 'Weekly',
    invMonthly: 'Monthly',
    invNet: 'Net',
    invOtherOut: 'Other Out',
    invPeriod: 'Period',
    invToday: 'Today',
    inv7Days: '7 days',
    inv30Days: '30 days',
    invCustom: 'Custom',
    invFrom: 'From',
    invTo: 'To',
    brandLabel: 'Brand',
    allBrands: 'All Brands',
    allStock: 'All Stock',
    allFilter: 'All',
    inStockStatus: 'In Stock',
    // v2.64.0 Master PRD Phase 2 — purchase management & goods receiving
    purchaseOrders: 'Purchase Orders',
    purchaseDesc: 'Create POs & receive goods',
    poNew: 'New Purchase Order',
    poSupplier: 'Supplier',
    poSupplierPhone: 'Supplier phone',
    poExpectedDate: 'Expected delivery date',
    poNote: 'Note',
    poItems: 'Items',
    poQty: 'Quantity',
    poUnitCost: 'Unit cost',
    poDraft: 'Draft',
    poOrdered: 'Ordered',
    poPartial: 'Partially Received',
    poReceived: 'Received',
    poCancelled: 'Cancelled',
    poSend: 'Send Order',
    poCancelOrder: 'Cancel Order',
    poReceive: 'Receive Goods',
    poReceivedGood: 'Good units',
    poDamaged: 'Damaged',
    poInvoiceNo: 'Supplier invoice no',
    poReceipts: 'Receiving sessions (GRN)',
    poExcessWarn: 'Receiving more than ordered!',
    poOrderedTotal: 'Ordered',
    poReceivedTotal: 'Received',
    poSaveDraft: 'Save Draft',
    poConfirmReceive: 'Confirm Receive',
    poNoItems: 'No purchase orders yet',
    poAddProduct: 'Add product',
    poLineTotal: 'Line total',
    poTotal: 'Total',
    poEdit: 'Edit',
    poDelete: 'Delete',
    // v2.65.0 Master PRD Phase 3 — label printing management
    labelsTabGenerate: 'Generate',
    labelsTabJobs: 'Print Jobs',
    ljNew: 'New Job',
    ljEmpty: 'No label jobs yet',
    ljEmptyHint: 'Jobs are auto-created from receiving, or save one from the generator',
    ljQty: 'Labels',
    ljPrinted: 'Printed',
    ljVerified: 'Verified',
    ljPrint: 'Print',
    ljReprint: 'Reprint',
    ljVerify: 'Verify',
    ljMarkApplied: 'Mark Applied',
    ljApplied: 'Applied',
    ljDelete: 'Delete',
    ljAll: 'All',
    ljPending: 'Pending',
    ljFromReceiving: 'From receiving',
    ljManual: 'Manual',
    ljPrintOk: 'Labels printed',
    ljVerifyOk: 'Job verified',
    ljAppliedOk: 'Marked as applied',
    ljDeleteOk: 'Job deleted',
    ljAutoLabel: 'Create a label job for each received line',
    ljSizeNarrow: 'Narrow',
    ljSizeSquare: 'Square',
    ljSizeCustom: 'Custom',
    ljCustomW: 'Width mm',
    ljCustomH: 'Height mm',
    ljCustomMargin: 'Margin mm',
    ljCustomGap: 'Gap mm',
    ljTestPrint: 'Test Print',
    ljTestOk: 'Test label generated',
    ljSaveAsJob: 'Save as Job',
    ljSaveJobOk: 'Label job saved',
    ljFormat: 'Format',
    // v2.66.0 Master PRD Phase 4 — damaged stock
    damagedStock: 'Damaged Stock',
    damagedDesc: 'Track & manage damaged units',
    dmgTotalUnits: 'Damaged units',
    dmgProducts: 'Products',
    dmgValue: 'Damaged value',
    dmgMark: 'Mark Damaged',
    dmgRestore: 'Restore to Stock',
    dmgWriteOff: 'Write Off',
    dmgQtyToMove: 'How many units?',
    dmgReason: 'Reason',
    dmgNote: 'Note',
    dmgConfirmMark: 'Confirm — these units will be marked damaged (out of sellable stock, still tracked)',
    dmgConfirmRestore: 'Confirm — these units will return to sellable stock',
    dmgConfirmWriteOff: 'Confirm — these units will be permanently written off',
    dmgEmpty: 'No damaged stock',
    dmgEmptyHint: 'Damaged units from receiving or marking appear here',
    dmgMovements: 'Recent movements',
    dmgKindToDamaged: 'Marked damaged',
    dmgKindRestore: 'Restored',
    dmgKindWriteOff: 'Written off',
    dmgKindReceiving: 'Damaged in receiving',
    dmgKindReturnDamaged: 'Damaged in return',
    retTitle: 'Returns & Exchange',
    retSub: 'Per-item returns / exchange against the original invoice',
    retFindBill: 'Find the invoice',
    retSearchHint: 'Bill no / mobile / name',
    retNoBill: 'No confirmed bill found',
    retSelectBill: 'Pick the bill to return against',
    retChange: 'Change',
    retCustomer: 'Customer',
    retItems: 'Items',
    retReturnQty: 'Return qty',
    retLeft: 'left',
    retCondition: 'Condition',
    retCondGood: 'Good',
    retCondDamaged: 'Damaged',
    retCondDefective: 'Defective',
    retReason: 'Reason (optional)',
    retPickUnit: 'Pick IMEI',
    retModeReturn: 'Return',
    retModeExchange: 'Exchange',
    retRefundMethod: 'Refund method',
    retMCash: 'Cash',
    retMUpi: 'UPI',
    retMCard: 'Card',
    retMDue: 'Due adj.',
    retReplacement: 'Replacement item',
    retPickProduct: 'Pick product',
    retPrice: 'Price',
    retCredit: 'Return credit',
    retNewTotal: 'New item value',
    retCustomerPays: 'Customer pays',
    retShopRefunds: 'Shop refunds',
    retNote: 'Note (optional)',
    retConfirm: 'Confirm',
    retConfirmTitle: 'Book this return?',
    retConfirmReturn: 'A credit note + ledger rows are minted — history is never deleted',
    retConfirmExchange: 'An exchange bill + credit note are minted — difference settled',
    retRecent: 'Recent returns',
    retNoRecent: 'No returns yet',
    retOkReturn: 'Return booked',
    retOkExchange: 'Exchange booked',
    retNothing: 'Enter a return quantity on a line',
    retExchangeNeedsProduct: 'Difference is positive — adjust the replacement price/qty',
    dmgMarkOk: 'Moved to damaged stock',
    dmgRestoreOk: 'Restored to good stock',
    dmgWriteOffOk: 'Written off',
    dmgSelectProduct: 'Select product',
    dmgGoodStock: 'Good stock',
    dmgDamagedLabel: 'Damaged',
    dmgHistory: 'Damaged stock history',
    dmgAll: 'All',
  },
  hi: {
    appName: 'PS TELECOM',
    loading: 'लोड हो रहा है...',
    next: 'अगला',
    skip: 'छोड़ें',
    getStarted: 'शुरू करें',
    selectLanguage: 'भाषा चुनें',
    selectLanguageDesc: 'अपनी पसंदीदा भाषा चुनें',
    bengali: 'বাংলা',
    english: 'English',
    hindi: 'हिन्दी',
    continue: 'जारी रखें',
    email: 'ईमेल',
    password: 'पासवर्ड',
    name: 'नाम',
    shopName: 'दुकान का नाम',
    dashboard: 'डैशबोर्ड',
    totalItems: 'कुल आइटम',
    lowItems: 'कम स्टॉक',
    todayTransaction: 'आज का लेनदेन',
    stockValue: 'स्टॉक मूल्य',
    categories: 'कैटेगरी',
    addCategory: 'कैटेगरी जोड़ें',
    searchProducts: 'प्रोडक्ट खोजें...',
    addProduct: 'प्रोडक्ट जोड़ें',
    lowStock: 'कम स्टॉक',
    stockIn: 'स्टॉक इन',
    stockOut: 'स्टॉक आउट',
    instantSell: 'तुरंत बिक्री',
    productName: 'प्रोडक्ट का नाम',
    category: 'कैटेगरी',
    searchOrCreateCategory: 'कैटेगरी लिखें — नई हो तो बन जाएगी',
    createCategory: 'बनाएं',
    categoryCreated: 'नई कैटेगरी बनाई गई',
    quantity: 'मात्रा',
    boxNumber: 'बॉक्स नंबर',
    purchasePrice: 'खरीद मूल्य',
    sellingPrice: 'बिक्री मूल्य',
    save: 'संरक्षित करें',
    cancel: 'रद्द करें',
    products: 'प्रोडक्ट',
    search: 'खोजें',
    profit: 'लाभ',
    daily: 'दैनिक',
    monthly: 'मासिक',
    revenue: 'आय',
    history: 'इतिहास',
    stockInLabel: 'स्टॉक इन',
    stockOutLabel: 'स्टॉक आउट',
    sellLabel: 'बिक्री',
    date: 'तारीख',
    profile: 'प्रोफाइल',
    changeName: 'नाम बदलें',
    darkMode: 'डार्क मोड',
    lightMode: 'लाइट मोड',
    languageChange: 'भाषा बदलें',
    reportDownload: 'रिपोर्ट डाउनलोड',
    backupRestore: 'बैकअप और रिस्टोर',
    backup: 'बैकअप',
    restore: 'रिस्टोर',
    resetAllData: 'सारा डेटा मिटाएं',
    reports: 'रिपोर्ट',
    categoryWise: 'कैटेगरी अनुसार',
    dailyReport: 'दैनिक रिपोर्ट',
    monthlyReport: 'मासिक रिपोर्ट',
    item: 'आइटम',
    sale: 'बिक्री',
    purchase: 'खरीद',
    stockInTitle: 'स्टॉक इन',
    stockOutTitle: 'स्टॉक आउट',
    instantSellTitle: 'तुरंत बिक्री',
    enterQuantity: 'मात्रा दर्ज करें',
    price: 'मूल्य',
    confirm: 'पुष्टि करें',
    invoice: 'इनवॉइस',
    customerName: 'ग्राहक का नाम',
    customerPhone: 'ग्राहक का फोन',
    lowStockAlert: 'कम स्टॉक अलर्ट',
    lowStockMsg: 'कुछ प्रोडक्ट का स्टॉक कम है',
    noData: 'कोई डेटा नहीं',
    delete: 'मिटाएं',
    edit: 'संपादन',
    areYouSure: 'क्या आप सुनिश्चित हैं?',
    thisActionCannot: 'यह काम पूर्ववत नहीं किया जा सकता',
    added: 'सफलतापूर्वक जोड़ा गया',
    csvDownloaded: 'CSV डाउनलोड हो गया',
    jsonDownloaded: 'JSON डाउनलोड हो गया',
    updated: 'सफलतापूर्वक अपडेट किया',
    deleted: 'सफलतापूर्वक मिटाया गया',
    success: 'सफल',
    error: 'त्रुटि',
    rent: 'किराया',
    electricity: 'बिजली',
    transport: 'यातायात',
    food: 'खाना',
    other: 'अन्य',
    duplicateProduct: 'इस नाम का प्रोडक्ट इस कैटेगरी में पहले से मौजूद है!',
    billingSettings: 'बिलिंग सेटिंग्स',
    billingSettingsDesc: 'दुकान, GST, हस्ताक्षर, QR',
    d1SyncTitle: 'क्लाउड सिंक (D1)',
    d1SyncDesc: 'डेटा सभी डिवाइस पर ऑटो सिंक होता है',
    d1SyncNow: 'अभी सिंक करें',
    d1LastSync: 'अंतिम सिंक',
    d1Never: 'अभी तक नहीं',
    d1StateSynced: 'अप टु डेट ✓',
    d1StateSyncing: 'सिंक हो रहा है…',
    d1StateError: 'सिंक समस्या — दोबारा दबाएं',
    d1StateOffline: 'ऑफलाइन — खुद कोशिश करेगा',
    d1SetupTitle: 'क्लाउड सिंक सेटअप',
    d1SetupShort: 'सेटअप',
    d1CreateTab: 'नया सिंक',
    d1JoinTab: 'डिवाइस जोड़ें',
    d1IdLabel: 'सिंक आईडी',
    d1PinLabel: 'सीक्रेट पिन',
    d1PinConfirm: 'पिन फिर लिखें',
    d1Generate: 'नई आईडी',
    d1CreateBtn: 'सिंक शुरू करें',
    d1JoinBtn: 'जुड़ें',
    d1PinHint: 'कम से कम 6 अक्षर — इसी पिन से डेटा एन्क्रिप्ट होता है और दूसरे डिवाइस जुड़ते हैं। भूल गए तो डेटा दोबारा नहीं जुड़ेगा।',
    d1JoinHint: 'पहले डिवाइस पर बनाई सिंक आईडी और पिन दें — सारा डेटा यहाँ भी दिखेगा।',
    d1ErrTaken: 'यह सिंक आईडी पहले से मौजूद है — दूसरी चुनें',
    d1ErrNotFound: 'सिंक आईडी नहीं मिली',
    d1ErrWrongPin: 'पिन गलत है',
    d1ErrBadId: 'आईडी कम से कम 4 अक्षर की हो (a-z, 0-9, -)',
    d1ErrBadPin: 'पिन कम से कम 6 अक्षर का हो',
    d1ErrMismatch: 'दोनों पिन मेल नहीं खा रहे',
    d1ErrOffline: 'इंटरनेट नहीं — बाद में कोशिश करें',
    d1ErrFail: 'कनेक्शन विफल — फिर कोशिश करें',
    d1ConnectedToast: 'सिंक चालू हो गया ✓',
    d1DisconnectedToast: 'सिंक बंद हो गया',
    d1NotConnected: 'सिंक बंद — सेटअप के लिए दबाएं',
    d1Disconnect: 'बंद करें',
    d1DisconnectConfirm: 'पक्का?',
    d1EncNote: 'डेटा पिन-एन्क्रिप्टेड — कोई नहीं पढ़ सकता',
    transactions: 'लेनदेन',
    expenses: 'खर्च',
    shopAddress: 'दुकान का पता',
    shopPhone: 'दुकान का फोन',
    proprietorName: 'स्वामी का नाम',
    billSharedWithPdf: 'बिल शेयर हो गया — WhatsApp पर PDF के साथ जाएगा ✓',
    directChatOpened: 'ग्राहक के WhatsApp पर PDF के साथ चैट खुल गई — भेजें ✓ दबाएं',
    gstNumberLabel: 'GST नंबर',
    enableGst: 'GST सक्षम करें',
    gstRate: 'GST दर (%)',
    defaultDiscount: 'डिफ़ॉल्ट छूट (%)',
    upiId: 'UPI आईडी',
    signature: 'हस्ताक्षर',
    paymentQr: 'पेमेंट QR कोड',
    uploadImage: 'छवि अपलोड करें',
    removeImage: 'हटाएं',
    billPrefix: 'बिल प्रीफिक्स',
    thankYouNote: 'धन्यवाद नोट',
    termsText: 'नियम और शर्तें',
    eBill: 'ई-बिल',
    createEBill: 'ई-बिल बनाएं',
    skipEBill: 'छोड़ें',
    eBillPromptDesc: 'क्या आप इस बिक्री के लिए ई-बिल बनाना चाहते हैं?',
    bills: 'बिल',
    transactionsLabel: 'लेनदेन',
    today: 'आज',
    yesterday: 'कल',
    subtotal: 'सबटोटल',
    discount: 'छूट',
    gst: 'GST',
    grandTotal: 'कुल राशि',
    paidAmount: 'भुगतान',
    dueAmount: 'बकाया',
    paymentMethod: 'भुगतान माध्यम',
    cash: 'नकद',
    upi: 'UPI',
    card: 'कार्ड',
    due: 'बकाया',
    note: 'नोट',
    generateBill: 'बिल बनाएं',
    billSaved: 'बिल सहेजा गया',
    viewPdf: 'PDF देखें',
    sharePdf: 'PDF साझा करें',
    whatsappSend: 'WhatsApp पर भेजें',
    downloadPdf: 'PDF डाउनलोड',
    billTemplate: 'बिल टेम्पलेट',
    billTemplateDesc: 'बिल स्क्रीन पर दिखने वाला स्टाइल चुनें',
    tplRoyalGold: 'रॉयल गोल्ड',
    tplRoyalGoldDesc: 'पुराना प्रीमियम गोल्ड स्टाइल',
    tplRoyalBlue: 'रॉयल ब्लू',
    tplRoyalBlueDesc: 'A4 PDF जैसा नेवी स्टाइल',
    tplClassicWhite: 'क्लासिक व्हाइट',
    tplClassicWhiteDesc: 'सफ़ेद कागज़, काली स्याही — पारंपरिक',
    tplModernDark: 'मॉडर्न डार्क',
    tplModernDarkDesc: 'मिनिमल, आधुनिक डार्क लुक',
    tplThermal: 'थर्मल रसीद',
    tplThermalDesc: 'ब्लूटूथ थर्मल प्रिंटर की असली झलक',
    thermalWidth: 'थर्मल कागज़ की चौड़ाई',
    thermalWidthDesc: 'अपने प्रिंटर के रोल के अनुसार चुनें',
    bluetoothPrint: 'ब्लूटूथ प्रिंट',
    selectPrinter: 'प्रिंटर चुनें',
    pairedCount: 'पेयर किए डिवाइस',
    noPairedPrinter: 'कोई पेयर किया ब्लूटूथ प्रिंटर नहीं मिला — पहले फ़ोन की Bluetooth सेटिंग से प्रिंटर पेयर करें',
    printing: 'प्रिंट हो रहा है…',
    printSent: 'प्रिंट हो गया ✓',
    printFailed: 'प्रिंट नहीं हुआ',
    printWebHint: 'ब्लूटूथ प्रिंट केवल APK ऐप में काम करता है',
    bluetoothBusy: 'एक प्रिंट चल रहा है, कृपया प्रतीक्षा करें',
    pdfAttachManually: 'PDF डाउनलोड हो गया — WhatsApp चैट में 📎 दबाकर फाइल जोड़कर भेजें',
    shareOpenInNewTab: 'शेयर करने के लिए पहले ऊपर दाईं ओर "Open in New Tab" दबाकर ऐप को अपने टैब में खोलें, फिर दोबारा कोशिश करें',
    makeBill: 'ई-बिल बनाएं',
    deleteBill: 'बिल मिटाएं',
    billDeleted: 'बिल मिटा दिया गया',
    viewBill: 'बिल देखें',
    soldAmount: 'बिक्री',
    dueBook: 'बकाया बही',
    dueBookDesc: 'किसका कितना बकाया — एक जगह',
    // Extra Income (v2.38.0)
    extraIncome: 'अतिरिक्त आय',
    extraIncomeDesc: 'अतिरिक्त आय दर्ज करें — सीधे लाभ में जुड़ेगी',
    eiSource: 'आय का स्रोत',
    eiSourcePh: 'जैसे: रिचार्ज कमीशन, स्क्रैप बिक्री',
    eiAmount: 'राशि (₹)',
    eiDate: 'तारीख',
    eiNote: 'नोट (वैकल्पिक)',
    eiNotePh: 'कहाँ से / किससे',
    eiAdd: 'आय जोड़ें',
    eiAdding: 'जोड़ा जा रहा है…',
    eiToday: 'आज की अतिरिक्त आय',
    eiTotal: 'सभी समय का कुल',
    eiHistory: 'आय इतिहास',
    eiEmpty: 'अभी कोई अतिरिक्त आय नहीं',
    eiEmptyBody: 'ऊपर फ़ॉर्म से पहली प्रविष्टि जोड़ें',
    eiAdded: 'आय जोड़ी गई — लाभ में जुड़ गई ✅',
    eiDeleted: 'प्रविष्टि हटाई गई',
    eiDelTitle: 'यह प्रविष्टि हटाएं?',
    eiDelBody: 'इसकी राशि लाभ से भी हट जाएगी।',
    eiProfitHint: 'यहाँ दर्ज राशि सीधे लाभ में जुड़ती है',
    eiInvalid: 'स्रोत लिखें और सही राशि दर्ज करें',
    totalDue: 'कुल बकाया',
    dueCustomersLabel: 'ग्राहक',
    dueBillsLabel: 'बाकी',
    markPaid: 'भुगतान हो गया',
    markPaidConfirm: 'पूरा बकाया भुगतान के रूप में दर्ज करें?',
    paymentRecorded: 'भुगतान दर्ज हुआ',
    whatsappRemind: 'रिमाइंडर',
    noDues: 'कोई बकाया नहीं 🎉',
    noDuesDesc: 'सभी ग्राहकों का हिसाब साफ़',
    searchDueCustomer: 'नाम या नंबर से खोजें…',
    dueRemindMsg: 'नमस्ते {name}, आपका ₹{amount} बकाया है ({bills} बिल)। कृपया भुगतान करें। — {shop}',
    deTabBill: 'बिल उधार',
    deTabEntry: 'उधार एंट्री',
    deAdd: 'नई उधार',
    deEdit: 'उधार बदलें',
    deCustomer: 'ग्राहक का नाम',
    deMobile: 'मोबाइल (वैकल्पिक)',
    deCustomerPhoto: 'ग्राहक की फोटो',
    deProduct: 'प्रोडक्ट का नाम',
    deProductPhoto: 'प्रोडक्ट की फोटो',
    deAmount: 'उधार राशि (₹)',
    deDate: 'उधार दिनांक',
    deSchedule: 'भुगतान अनुसूची (किस्ती)',
    deScheduleHint: 'वैकल्पिक — निश्चित योजना न हो तो खाली छोड़ें।',
    deAddInstallment: 'किस्ती जोड़ें',
    deAutoSplit: 'मासिक किस्ती (₹)',
    deKistiCap: 'किस्ती बहुत अधिक हैं (अधिकतम {max}) — मासिक राशि बढ़ाएँ।',
    deAutoSplitBtn: 'बनाएं',
    deUnassigned: 'शेड्यूल में बाकी: ₹{amount}',
    deOverAssigned: 'शेड्यूल कुल से अधिक: ₹{amount}',
    deNote: 'नोट (वैकल्पिक)',
    dePhotoHint: 'JPG/PNG — सिंक के लिए कंप्रेस होगा',
    deStatusPaid: 'भुगतान हुआ',
    deStatusPartial: 'आंशिक भुगतान',
    deStatusPending: 'बाकी है',
    deNextDue: 'अगली किस्ती',
    deNoSchedule: 'कोई शेड्यूल नहीं',
    deRecordPayment: 'भुगतान दर्ज करें',
    deInstallmentPaid: 'किस्ती जमा हुई',
    deKisti: 'किस्ती',
    deNoEntries: 'कोई उधार एंट्री नहीं',
    deNoEntriesDesc: 'फोटो और किस्ती के साथ नई उधार एंट्री जोड़ें',
    deDeleteConfirm: 'यह उधार एंट्री हटाएं? सभी डिवाइस से हट जाएगी।',
    deDetails: 'उधार विवरण',
    deCollected: 'वसूल हुआ',
    deCollectedOf: 'जमा',
    deCollectKisti: 'यह किस्ती वसूलें',
    dePaidOn: 'जमा हुआ',
    deOutstanding: 'कुल बाकी',
    deEntryDate: 'एंट्री तिथि',
    deDueOn: 'देय तिथि',
    deChange: 'बदलें',
    deUpload: 'अपलोड',
    deRemove: 'हटाएं',
    dePartialAmount: 'आंशिक राशि दर्ज करें (बाकी: ₹{amount})',
    deFullRemaining: 'पूरा उधार (₹{amount}) भुगतान दर्ज करें?',
    exportCsvTitle: 'डेटा एक्सपोर्ट (CSV)',
    exportCsvDesc: 'Excel/Google Sheets में खुलेगा',
    productsCsv: 'प्रोडक्ट CSV',
    billsCsv: 'बिल CSV',
    csvExported: 'CSV डाउनलोड हुआ',
    cloudStaticTitle: 'इस मिरर पर क्लाउड सिंक बंद है',
    cloudStaticBody: 'यह ऐप का स्टैटिक वेब मिरर (GitHub Pages) है — ब्राउज़र से सीधे Cloudflare D1 तक पहुँच संभव नहीं है। ऑटो-सिंक फ़ोन APK या सर्वर-होस्टेड बिल्ड (Vercel/Workers) पर चलता है। यहाँ डाला डेटा इसी ब्राउज़र में सुरक्षित रहता है।',
    setupStep1: 'dash.cloudflare.com पर लॉगिन करें',
    setupStep2: 'Workers & Pages → D1 के अंतर्गत अपना डेटाबेस खोलें',
    setupStep3: 'Database ID और Account ID कॉपी करें',
    setupStep4: 'My Profile → API Tokens से एक टोकन बनाएँ',
    setupStep5: 'तीनों मान टोकन सहित पेस्ट करके सेव करें',
    accountId: 'अकाउंट आईडी',
    apiToken: 'API टोकन',
    databaseId: 'डेटाबेस आईडी',
    autoSync: 'ऑटो सिंक',
    autoSyncDesc: 'बैकअप और सिंक बैकग्राउंड में अपने आप चलता है',
    autoSyncDone: 'सिंक पूरा हुआ',
    autoSyncFailed: 'सिंक विफल हुआ',
    autoSyncFirstNote: 'पहली सिंक में पूरा डेटा जाता है, फिर केवल बदलाव जाते हैं',
    autoSyncLast: 'अंतिम सिंक',
    autoSyncPending: 'बदलाव सिंक की प्रतीक्षा में',
    autoSyncRunNow: 'अभी सिंक करें',
    autoSyncRunning: 'सिंक हो रहा है…',
    backingUp: 'बैकअप हो रहा है…',
    backupNow: 'अभी बैकअप करें',
    backupToCloud: 'क्लाउड पर बैकअप',
    clearCredentials: 'सेव की गई कुंजियाँ हटाएँ',
    cloudAutoRestoreDoneToast: 'क्लाउड से डेटा रिस्टोर हुआ',
    cloudBackup: 'क्लाउड बैकअप',
    cloudBackupDone: 'क्लाउड बैकअप पूरा',
    cloudBackupOwner: 'मालिक',
    cloudDbEmpty: 'क्लाउड डेटाबेस खाली है',
    cloudInfo: 'आपका डेटा एन्क्रिप्ट होकर क्लाउड जाता है — कुंजी के बिना कोई नहीं पढ़ सकता।',
    cloudManagedDesc: 'यह डिवाइस ऐप-प्रबंधিত क्लাউड कনেক्शन उपयोग कर रहा है — कुछ पेस्ट करने की ज़रूरत नहीं।',
    cloudManagedTitle: 'प्रबंधিত कनेक्शन',
    cloudRestoreDesc: 'इससे इस डिवাইस का डेटा क्लाउड कॉपी से बदल जाएगा। जारी रखें?',
    cloudRestoreDone: 'रिस्टोर पूरा हुआ',
    cloudRestoreTitle: 'क्लाउड से रिस्टोर',
    cloudStatusConnected: 'कनेक्टेड',
    cloudStatusNotConnected: 'कनेक्टेड नहीं',
    cloudSync: 'क्लाउड सिंक',
    cloudUseOwnCreds: 'अपनी कुंजी उपयोग करें',
    connecting: 'कनेक्ट हो रहा है…',
    connectionFailed: 'कनेक्शन विफल',
    connectionOk: 'कनेक्शन ठीक है',
    copy: 'कॉपी',
    copyFailed: 'कॉपी नहीं हुआ',
    fillAllFields: 'सभी फ़ील्ड भरें',
    invalidAccountIdHint: '32 अक्षर का हेक्स Account ID दें',
    invalidDatabaseIdHint: 'UUID फ़ॉर्मेट का Database ID दें',
    invalidSetupCode: 'सेटअप कोड अमान्य है',
    lastCloudBackup: 'अंतिम बैकअप',
    lastSynced: 'अंतिम सिंक',
    liveSync: 'लाइव सिंक',
    never: 'कभी नहीं',
    neverSynced: 'कभी सिंक नहीं हुआ',
    restoreDifferentAccountWarn: 'क्लाउड बैकअप {email} अकाउंट का है — दूसरे अकाउंट पर रिस्टोर न करें।',
    restoreFromCloud: 'क्लाउड से रिस्टोर करें',
    restoring: 'रिस्टोर हो रहा है…',
    rulesHint: 'बैकअप नियम',
    saveTestConnection: 'सेव और कनेक्शन जाँच',
    setupCodeConnect: 'सेटअप कोड से कनेक्ट कরেন',
    setupCodeCopied: 'सेटअप कोड कॉपी हुआ',
    setupCodeDesc: 'एक कॉपी-पेस्ट में इस डिवाइस की क्लाउड कुंजी दूसरे डिवाइस पर चली जाएगी।',
    setupCodePasteLabel: 'सेटअप कोड पेस্ট करें',
    setupCodeTitle: 'सेटअप कोड',
    setupGuide: 'सेटअप गाइड',
    syncDone: 'सिंক पूरा',
    syncFailed: 'सिंक विफল',
    syncing: 'सिंक हो रहा है…',
    tokenSavedHint: 'टोकन केवल इसी डिवाइस पर रहता है',
    errTokenInvalid: 'API टोकन अमान्य या समाप्त',
    errMissingCreds: 'Account ID, Database ID और टोकन — तीनों चाहिए',
    errIdsWrong: 'Account/Database ID टोकन से मेल नहीं खाता',
    errIdsMalformed: 'आईडी फ़ॉर्मेट गलत है — डैशबोर्ड से फिर कॉपी करें',
    errRateLimit: 'बहुत अधिक अनुरोध — थोड़ा रुकें',
    errTimeout: 'Cloudflare अनुरोध का समय समाप्त',
    saved: 'सहेजा गया',
    adminPanel: 'एडमिन पैनल (वेब)',
    adminPanelDesc: 'ब्राउज़र में अलग Vyapar-स्टाइल कंसोल — वही डेटाबेस',
    // App Lock (v2.18.0)
    appLock: 'ऐप लॉक',
    appLockDesc: 'ऐप खोलने के लिए फ़ोन का स्क्रीन लॉक लगेगा (फ़िंगरप्रिंट/पिन)',
    appLockUnavailable: 'इस फ़ोन पर स्क्रीन लॉक सेट नहीं है — पहले फ़ोन सेटिंग्स में स्क्रीन लॉक लगाएं',
    appLockOnToast: 'ऐप लॉक चालू — अब ऐप खोलने पर स्क्रीन लॉक मांगा जाएगा',
    appLockOffToast: 'ऐप लॉक बंद',
    lockTitle: 'ऐप लॉक है',
    lockSubtitle: 'जारी रखने के लिए फ़ोन के स्क्रीन लॉक से सत्यापित करें',
    lockUnlock: 'अनलॉक करें',
    lockPromptTitle: 'PS TELECOM अनलॉक करें',
    lockPromptSubtitle: 'फ़ोन के स्क्रीन लॉक से सत्यापित करें',
    lockCancelled: 'अनलॉक रद्द हुआ — फिर से कोशिश करें',
    lockFailed: 'सत्यापित नहीं हो सका — फिर कोशिश करें',
    lockSecured: 'यह ऐप आपके फ़ोन के स्क्रीन लॉक से सुरक्षित है',
    lockNow: 'अभी लॉक करें',
    lockNowDesc: 'ऐप तुरंत लॉक होगा — स्क्रीन लॉक से खोलें',
    lockNowToast: 'ऐप लॉक हो गया — वापस आकर अनलॉक करें',
    lockNowFailToast: 'लॉक नहीं हो सका — पहले फ़ोन में स्क्रीन लॉक सेट करें',
    // Scanner (v2.57.0 PRD Phase 4)
    scanner: 'स्कैनर',
    scannerSubtitle: 'प्रोडक्ट खोजने के लिए स्कैन करें',
    scannerCamera: 'कैमरा',
    scannerDevice: 'डिवाइस',
    scannerStartCam: 'कैमरा चालू करें',
    scannerStopCam: 'कैमरा बंद करें',
    scannerStarting: 'कैमरा चालू हो रहा है…',
    scannerCamPerm: 'कैमरे की अनुमति चाहिए — ब्राउज़र सेटिंग्स में अनुमति दें',
    scannerNoCamera: 'कोई कैमरा नहीं मिला',
    scannerTorch: 'टॉर्च',
    scannerFlipCam: 'कैमरा बदलें',
    scannerManual: 'मैनुअल एंट्री',
    scannerManualPh: 'कोड लिखें या पेस्ट करें',
    scannerFound: 'प्रोडक्ट मिल गया',
    scannerNotFound: 'प्रोडक्ट नहीं मिला',
    scannerSell: 'बिक्री करें',
    scannerDetails: 'डिटेल्स',
    scannerAddWithCode: 'इस कोड से प्रोडक्ट जोड़ें',
    scannerAttach: 'इस कोड को किसी प्रोडक्ट से जोड़ें',
    scannerAttachPh: 'नाम से प्रोडक्ट खोजें',
    scannerAttachBtn: 'कोड जोड़ें',
    scannerAttachOk: 'कोड जुड़ गया',
    scannerSession: 'इस सेशन के स्कैन',
    scannerSessionEmpty: 'अभी कुछ स्कैन नहीं हुआ',
    scannerDeviceTest: 'डिवाइस टेस्ट',
    scannerDeviceOk: 'स्कैनर डिवाइस काम कर रहा है',
    scannerDeviceHint: 'USB/ब्लूटूथ स्कैनर जोड़कर इस स्क्रीन पर स्कैन करें — कोड अपने आप पकड़ में आएगा',
    scannerSearching: 'खोजा जा रहा है…',
    barcodeLabel: 'बारकोड (स्कैन करके भरें)',
    barcodeScanBtn: 'स्कैन',
    barcodeScanOk: 'बारकोड भर दिया गया',
    // Stock op fields — PRD Phase 5 (v2.58.0)
    supplier: 'सप्लायर',
    supplierInvoiceNo: 'सप्लायर इनवॉइस नं',
    notesLabel: 'नोट',
    reasonLabel: 'स्टॉक आउट का कारण',
    reasonSale: 'बिक्री',
    reasonDamaged: 'खराब',
    reasonLost: 'खोया',
    reasonInternalUse: 'स्वयं का उपयोग',
    reasonReturnSupplier: 'सप्लायर को वापसी',
    reasonOther: 'अन्य',
    nonSaleInfo: 'यह एंट्री राजस्व/लाभ में नहीं गिनी जाएगी — केवल स्टॉक घटेगा',
    optionalLabel: 'वैकल्पिक',
    referenceLabel: 'रेफरेंस नं',
    // Stock adjustments + history filters — PRD Phase 6 (v2.59.0)
    adjustments: 'एडजस्टमेंट',
    adjustmentsDesc: 'स्टॉक सुधार अनुरोध और अनुमोदन',
    adjNewRequest: 'नया अनुरोध',
    adjPending: 'लंबित',
    adjApproved: 'अनुमोदित',
    adjRejected: 'अस्वीकृत',
    adjAll: 'सभी',
    adjNewQty: 'नई स्टॉक मात्रा',
    adjCurrentStock: 'वर्तमान स्टॉक',
    adjReasonPh: 'कारण लिखें (गिनती गलत, खराब...)',
    adjRequestedBy: 'अनुरोधकर्ता',
    adjDecidedBy: 'निर्णय',
    adjEmpty: 'कोई एडजस्टमेंट नहीं',
    adjApproveQ: 'अनुमोदन करें?',
    adjRejectQ: 'अस्वीकार करें?',
    adjApproveDesc: 'स्टॉक वर्तमान संख्या पर सही होगा — इतिहास में correction एंट्री जाएगी',
    adjRejectDesc: 'स्टॉक अपरिवर्तित रहेगा — अनुरोध रद्द हो जाएगा',
    adjApprove: 'अनुमोदन',
    adjReject: 'अस्वीकार',
    adjRequestSent: 'एडजस्टमेंट अनुरोध सबमिट हुआ',
    adjApprovedMsg: 'अनुमोदित — स्टॉक अपडेट हुआ',
    adjRejectedMsg: 'अनुरोध अस्वीकृत हुआ',
    adjDiffLabel: 'परिवर्तन',
    adjSameQty: 'नई मात्रा वर्तमान स्टॉक के बराबर — बदलाव चाहिए',
    adjCorrection: 'करेक्शन',
    adjChangeCol: 'पहले → नया',
    adjRequestFor: 'स्टॉक एडजस्टमेंट चाहें',
    statusLabel: 'स्थिति',
    filtersLabel: 'फ़िल्टर',
    dateFrom: 'तारीख से',
    dateTo: 'तारीख तक',
    staffLabel: 'स्टाफ',
    clearFilters: 'फ़िल्टर हटाएं',
    printLabel: 'प्रिंट',
    csvLabel: 'CSV',
    typeLabel: 'प्रकार',
    labels: 'लेबल',
    labelsDesc: 'Code128/QR लेबल — शीट प्रिंट और PDF',
    labelsSearchPh: 'प्रोडक्ट खोजें (नाम/बॉक्स/कोड)...',
    labelsBatch: 'बैच',
    labelsCopies: 'कॉपी',
    labelsSize: 'लेबल साइज़',
    labelsSizeSmall: 'छोटा',
    labelsSizeMedium: 'मध्यम',
    labelsSizeLarge: 'बड़ा',
    labelsShowPrice: 'कीमत दिखाएं',
    labelsShowShop: 'दुकान का नाम',
    labelsPrint: 'शीट प्रिंट',
    labelsPdf: 'PDF डाउनलोड',
    labelsEmpty: 'बैच खाली है',
    labelsEmptyHint: 'ऊपर खोजें और प्रोडक्ट जोड़ें',
    labelsNoCode: 'कोड नहीं',
    labelsGenQr: 'QR बनाएं',
    labelsAdded: 'बैच में जोड़ा गया',
    labelsRemoved: 'बैच से हटाया गया',
    labelsQrOk: 'इंटर्नल QR बनाया और जोड़ा गया',
    labelsPrintOk: ' लेबल प्रिंट हो रहे हैं',
    labelsPdfOk: ' लेबल PDF सेव हुए',
    labelsPreparing: 'तैयार हो रहा है...',
    labelsCodeBarcode: 'बारकोड',
    labelsCodeQr: 'QR कोड',
    labelsTotal: 'कुल लेबल',
    labelsTooMany: 'अधिकतम 60 प्रोडक्ट जोड़े जा सकते हैं',
    labelsSkipped: ' छूट गए (200 लेबल सीमा)',
    labelsPreview: 'प्रीव्यू',
    labelsPrintFor: 'इस प्रोडक्ट का लेबल प्रिंट करें',
    // v2.61.0 PRD Phase 8 — scan-into-invoice + draft/cancel bills
    scanPick: 'स्कैन करके चुनें',
    scanPickShort: 'स्कैन',
    scanPickFound: 'मिल गया',
    scanPickNotFound: 'इस कोड का कोई प्रोडक्ट नहीं मिला',
    scanPickHint: 'स्कैनर से कोड स्कैन करें — या नीचे टाइप करें',
    scanPickZero: 'स्टॉक खत्म — फिर भी जोड़ा गया, चेकआउट में दोबारा जांच होगी',
    // v2.62.0 PRD Phase 9 — inventory dashboard + inventory report + product filters
    totalQty: 'कुल मात्रा',
    outOfStock: 'स्टॉक समाप्त',
    stockMovement: 'आज की स्टॉक मूवमेंट',
    entriesCount: '{n} एंट्री',
    invReport: 'इन्वेंटरी',
    invGrouping: 'समूहन',
    invDaily: 'दैनिक',
    invWeekly: 'साप्ताहिक',
    invMonthly: 'मासिक',
    invNet: 'नेट',
    invOtherOut: 'अन्य आउट',
    invPeriod: 'अवधि',
    invToday: 'आज',
    inv7Days: '7 दिन',
    inv30Days: '30 दिन',
    invCustom: 'कस्टम',
    invFrom: 'से',
    invTo: 'तक',
    brandLabel: 'ब्रांड',
    allBrands: 'सभी ब्रांड',
    allStock: 'सभी स्टॉक',
    allFilter: 'सभी',
    inStockStatus: 'स्टॉक में',
    // v2.64.0 Master PRD Phase 2 — purchase management & goods receiving
    purchaseOrders: 'क्रय ऑर्डर',
    purchaseDesc: 'PO बनाएं और माल प्राप्त करें',
    poNew: 'नया क्रय ऑर्डर',
    poSupplier: 'सप्लायर',
    poSupplierPhone: 'सप्लायर फोन',
    poExpectedDate: 'अपेक्षित डिलीवरी तिथि',
    poNote: 'नोट',
    poItems: 'उत्पाद सूची',
    poQty: 'मात्रा',
    poUnitCost: 'यूनिट दाम',
    poDraft: 'ड्राफ्ट',
    poOrdered: 'ऑर्डर किया गया',
    poPartial: 'आंशिक प्राप्त',
    poReceived: 'प्राप्त',
    poCancelled: 'रद्द',
    poSend: 'ऑर्डर भेजें',
    poCancelOrder: 'ऑर्डर रद्द करें',
    poReceive: 'माल प्राप्त करें',
    poReceivedGood: 'अच्छे यूनिट',
    poDamaged: 'क्षतिग्रस्त',
    poInvoiceNo: 'सप्लायर इनवॉयस नं',
    poReceipts: 'प्राप्ति सत्र (GRN)',
    poExcessWarn: 'ऑर्डर से अधिक प्राप्त हो रहा है!',
    poOrderedTotal: 'ऑर्डर किया',
    poReceivedTotal: 'प्राप्त',
    poSaveDraft: 'ड्राफ्ट सेव',
    poConfirmReceive: 'प्राप्ति की पुष्टि करें',
    poNoItems: 'अभी कोई क्रय ऑर्डर नहीं',
    poAddProduct: 'उत्पाद जोड़ें',
    poLineTotal: 'लाइन कुल',
    poTotal: 'कुल',
    poEdit: 'संपादित करें',
    poDelete: 'हटाएं',
    // v2.65.0 Master PRD Phase 3 — label printing management
    labelsTabGenerate: 'लेबल बनाएं',
    labelsTabJobs: 'प्रिंट जॉब',
    ljNew: 'नया जॉब',
    ljEmpty: 'अभी कोई लेबल जॉब नहीं',
    ljEmptyHint: 'प्राप्ति से ऑटो जॉब बनते हैं, या जेनरेटर से सेव करें',
    ljQty: 'लेबल',
    ljPrinted: 'प्रिंट',
    ljVerified: 'सत्यापित',
    ljPrint: 'प्रिंट',
    ljReprint: 'री-प्रिंट',
    ljVerify: 'सत्यापित करें',
    ljMarkApplied: 'लगाया चिह्नित करें',
    ljApplied: 'लगाया',
    ljDelete: 'हटाएं',
    ljAll: 'सभी',
    ljPending: 'प्रतीक्षारत',
    ljFromReceiving: 'प्राप्ति से',
    ljManual: 'मैनुअल',
    ljPrintOk: 'लेबल प्रिंट हुए',
    ljVerifyOk: 'जॉब सत्यापित',
    ljAppliedOk: 'लगाया चिह्नित हुआ',
    ljDeleteOk: 'जॉब हटाया गया',
    ljAutoLabel: 'प्रत्येक प्राप्त लाइन के लिए लेबल जॉब बनेगा',
    ljSizeNarrow: 'नैरो',
    ljSizeSquare: 'स्क्वायर',
    ljSizeCustom: 'कस्टम',
    ljCustomW: 'चौड़ाई mm',
    ljCustomH: 'ऊंचाई mm',
    ljCustomMargin: 'मार्जिन mm',
    ljCustomGap: 'गैप mm',
    ljTestPrint: 'टेस्ट प्रिंट',
    ljTestOk: 'टेस्ट लेबल बना',
    ljSaveAsJob: 'जॉब सेव करें',
    ljSaveJobOk: 'लेबल जॉब सेव हुआ',
    ljFormat: 'फॉर्मेट',
    // v2.66.0 Master PRD Phase 4 — damaged stock
    damagedStock: 'डैमेज स्टॉक',
    damagedDesc: 'डैमेज यूनिट ट्रैक और मैनेज करें',
    dmgTotalUnits: 'डैमेज यूनिट',
    dmgProducts: 'उत्पाद',
    dmgValue: 'डैमेज मूल्य',
    dmgMark: 'डैमेज मार्क करें',
    dmgRestore: 'स्टॉक में वापस',
    dmgWriteOff: 'राइट-ऑफ',
    dmgQtyToMove: 'कितने यूनिट?',
    dmgReason: 'कारण',
    dmgNote: 'नोट',
    dmgConfirmMark: 'पुष्टि करें — ये यूनिट डैमेज मार्क होंगे (बिक्री से हटेंगे, ट्रैक रहेंगे)',
    dmgConfirmRestore: 'पुष्टि करें — ये यूनिट बिक्री योग्य स्टॉक में लौटेंगे',
    dmgConfirmWriteOff: 'पुष्टि करें — ये यूनिट स्थायी रूप से राइट-ऑफ होंगे',
    dmgEmpty: 'कोई डैमेज स्टॉक नहीं',
    dmgEmptyHint: 'ग्रहण या मार्किंग से डैमेज यूनिट यहाँ दिखेंगे',
    dmgMovements: 'हाल की मूवमेंट',
    dmgKindToDamaged: 'डैमेज मार्क',
    dmgKindRestore: 'स्टॉक में वापस',
    dmgKindWriteOff: 'राइट-ऑफ',
    dmgKindReceiving: 'ग्रहण में डैमेज',
    dmgKindReturnDamaged: 'रिटर्न में डैमेज',
    retTitle: 'रिटर्न और एक्सचेंज',
    retSub: 'मूल इनवॉइस के आधार पर प्रति-आइटम रिटर्न / एक्सचेंज',
    retFindBill: 'इनवॉइस खोजें',
    retSearchHint: 'बिल नंबर / मोबाइल / नाम',
    retNoBill: 'कोई कन्फर्म बिल नहीं मिला',
    retSelectBill: 'रिटर्न के लिए बिल चुनें',
    retChange: 'बदलें',
    retCustomer: 'कस्टमर',
    retItems: 'आइटम',
    retReturnQty: 'रिटर्न मात्रा',
    retLeft: 'बाकी',
    retCondition: 'स्थिति',
    retCondGood: 'अच्छा',
    retCondDamaged: 'डैमेज',
    retCondDefective: 'डिफेक्टिव',
    retReason: 'कारण (वैकल्पिक)',
    retPickUnit: 'IMEI चुनें',
    retModeReturn: 'रिटर्न',
    retModeExchange: 'एक्सचेंज',
    retRefundMethod: 'रीफंड तरीका',
    retMCash: 'नकद',
    retMUpi: 'UPI',
    retMCard: 'कार्ड',
    retMDue: 'बाकी कटेगा',
    retReplacement: 'एक्सचेंज में नया उत्पाद',
    retPickProduct: 'उत्पाद चुनें',
    retPrice: 'कीमत',
    retCredit: 'रिटर्न क्रेडिट',
    retNewTotal: 'नए उत्पाद का मूल्य',
    retCustomerPays: 'कस्टमर देगा',
    retShopRefunds: 'दुकान वापस देगी',
    retNote: 'नोट (वैकल्पिक)',
    retConfirm: 'पुष्टि करें',
    retConfirmTitle: 'यह रिटर्न बुक करें?',
    retConfirmReturn: 'क्रेडिट नोट + लेजर रो बनेंगे — इतिहास कभी नहीं मिटता',
    retConfirmExchange: 'एक्सचेंज बिल + क्रेडिट नोट बनेंगे — अंतर हिसाब होगा',
    retRecent: 'हाल के रिटर्न',
    retNoRecent: 'अभी कोई रिटर्न नहीं',
    retOkReturn: 'रिटर्न बुक हो गया',
    retOkExchange: 'एक्सचेंज बुक हो गया',
    retNothing: 'किसी लाइन पर रिटर्न मात्रा दर्ज करें',
    retExchangeNeedsProduct: 'अंतर ज़्यादा है — रिप्लेसमेंट कीमत/मात्रा ठीक करें',
    dmgMarkOk: 'डैमेज स्टॉक में जोड़ा गया',
    dmgRestoreOk: 'स्टॉक में वापस आया',
    dmgWriteOffOk: 'राइट-ऑफ हो गया',
    dmgSelectProduct: 'उत्पाद चुनें',
    dmgGoodStock: 'अच्छा स्टॉक',
    dmgDamagedLabel: 'डैमेज',
    dmgHistory: 'डैमेज स्टॉक इतिहास',
    dmgAll: 'सभी',
  },
};

export function t(key: keyof TranslationKeys, lang: Language): string {
  return translations[lang]?.[key] || translations.en[key] || key;
}
