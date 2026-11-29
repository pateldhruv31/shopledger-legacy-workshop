var assert = require('node:assert/strict');
var test = require('node:test');

var store = require('../lib/store');
var orderRouter = require('../routes/orders');
var pricing = require('../lib/pricing');
var invoice = require('../lib/invoice');

function checkoutHandler() {
  var route = orderRouter.stack.find(function (layer) {
    return layer.route && layer.route.path === '/orders' && layer.route.methods.post;
  });
  return route.route.stack[0].handle;
}

function placeOrder(body) {
  var db = {
    products: [{ id: 1, sku: 'RICE-1', name: 'Rice', hsn: '1006', price: 100, stock: 10 }],
    orders: [],
    customers: [],
    settlements: [],
    auditLog: [],
    nextOrderId: 1001
  };
  var originalRead = store.read;
  var originalWrite = store.write;
  var originalAppendAudit = store.appendAudit;
  var result;

  store.read = function () { return db; };
  store.write = function () {};
  store.appendAudit = function () {};

  try {
    checkoutHandler()(
      { body: body },
      {
        status: function (code) { result = { status: code }; return this; },
        json: function (value) { result.body = value; return this; }
      }
    );
  } finally {
    store.read = originalRead;
    store.write = originalWrite;
    store.appendAudit = originalAppendAudit;
  }

  return result;
}

test('checkout prices an HSN 1006 line at 5% GST', function () {
  var result = pricing.computeTotals([
    { id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }
  ], '');

  assert.equal(result.tax, 5);
  assert.equal(result.total, 105);
  assert.equal(result.cgst, 2.5);
  assert.equal(result.sgst, 2.5);
});

test('invoice GST breakdown and total match the amount recorded at checkout', function () {
  var result = placeOrder({ items: [{ id: 1, qty: 1 }] });
  var invoiceFigures = invoice.computeInvoiceFigures(result.body);

  assert.equal(result.status, 201);
  assert.equal(result.body.tax, 5);
  assert.equal(result.body.total, 105);
  assert.equal(Object.hasOwn(result.body.items[0], 'gstRate'), false);
  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.tax, result.body.tax);
  assert.equal(invoiceFigures.total, result.body.total);
});

test('invoice uses checkout coupon allocation and GST calculation', function () {
  var order = {
    coupon: 'WELCOME',
    items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }]
  };
  var checkout = pricing.computeTotals(order.items, order.coupon);
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(checkout.discount, 5);
  assert.equal(checkout.tax, 4.75);
  assert.equal(checkout.total, 99.75);
  assert.equal(invoiceFigures.discount, checkout.discount);
  assert.equal(invoiceFigures.tax, checkout.tax);
  assert.equal(invoiceFigures.total, checkout.total);
});
