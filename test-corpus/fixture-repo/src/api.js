function fetchUser(id) {
  return fetch("/api/users/" + id).then(function (res) {
    return res.json();
  });
}

function fetchOrders(userId) {
  return fetch("/api/orders?user=" + userId).then(function (res) {
    return res.json();
  });
}

function fetchInvoice(orderId) {
  return fetch("/api/invoices/" + orderId).then(function (res) {
    return res.json();
  });
}

module.exports = { fetchUser, fetchOrders, fetchInvoice };
