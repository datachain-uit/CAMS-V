const fetch = require("node-fetch");

class POSTHttp {

async post(url, data) {

const response = await fetch(url, {
	method: 'POST',
	headers: {
		'Content-type': 'application/json'
	},
	body: JSON.stringify(data)
});

const resData = await response.json();

return resData;
}
}

exports.POSTHttp = POSTHttp;
