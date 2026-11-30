const crypto = require('crypto');

// Invoice numbers are unique across every gym. The clock alone is not enough: two payments recorded in the same millisecond
// (two desks, two gyms) got the same number and the second was refused as "That record already exists".
const newInvoiceNumber = () => `INV-${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

module.exports = { newInvoiceNumber };
