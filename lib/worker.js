const { verify } = require("../helpers/types");
const { parseJson } = require("../helpers/utilites");
const { filesList, read } = require("./data");
const url = require("url");
const http = require("http");
const https = require("https");
const lib = require("./data");
const { sendTwilioSms } = require("../helpers/notifications");

const worker = {};

worker.validateData = (checkdata) => {
	const validatedData = verify.checkObj.check(checkdata);

	if (!validatedData) {
		console.log("Invalid check data:", checkdata.id);
		return;
	}

	const check_data = {
		...checkdata,
		...validatedData,
	};

	check_data.state =
		typeof check_data.state === "string" && ["up", "down"].includes(check_data.state)
			? check_data.state
			: "down";

	check_data.last_checked =
		typeof check_data.last_checked === "number" && check_data.last_checked > 0
			? check_data.last_checked
			: false;

	worker.performCheck(check_data);
};

worker.performCheck = (check_data) => {
	const methods = check_data.method;
	const results = [];

	const parsedUrl = new URL(`${check_data.protocol}://${check_data.url}`);

	const requestProtocols = {
		http,
		https,
	};

	const requestModule = requestProtocols[check_data.protocol];

	if (!requestModule || !Array.isArray(methods) || methods.length === 0) {
		worker.processCheckOutcome(check_data, {
			error: true,
			success: false,
		});
		return;
	}

	methods.forEach((method) => {
		const requestOptions = {
			protocol: parsedUrl.protocol,
			hostname: parsedUrl.hostname,
			port: parsedUrl.port || undefined,
			method: method.toUpperCase(),
			path: `${parsedUrl.pathname}${parsedUrl.search}`,
			timeout: check_data.timeout * 1000,
		};

		let completed = false;

		const finish = (result) => {
			if (completed) return;

			completed = true;
			results.push(result);

			if (results.length === methods.length) {
				const success = results.every((result) => result.success);

				worker.processCheckOutcome(check_data, {
					error: !success,
					success,
					results,
				});
			}
		};

		const req = requestModule.request(requestOptions, (res) => {
			res.resume();

			finish({
				success: check_data.successCodes.includes(res.statusCode),
				method,
				statusCode: res.statusCode,
				error: false,
			});
		});

		req.on("error", (err) => {
			finish({
				success: check_data.successCodes.includes(res.statusCode),
				method,
				error: true,
				value: err.message,
			});
		});

		req.on("timeout", () => {
			req.destroy(new Error("Request timed out"));
		});

		req.end();
	});
};

worker.processCheckOutcome = (check_data, check_outcome) => {
	const state = check_outcome.success ? "up" : "down";

	const alertNeeded = !!check_data.last_checked && check_data.state !== state;

	const new_check_data = {
		...check_data,
		state,
		last_checked: Date.now(),
	};

	lib.update("checks", new_check_data.id, new_check_data, (err) => {
		if (!err) {
			console.log(
				`Check ${new_check_data.id}: ${state.toUpperCase()}`,
				check_outcome.results || "",
			);

			if (alertNeeded) {
				worker.alertUserToStatusChange(new_check_data);
			} else {
				console.log("No Alert Needed");
			}
		} else {
			console.log("Error while trying to save check data:", err);
		}
	});
};

worker.alertUserToStatusChange = (new_check_data) => {
	const methods = new_check_data.method.map((method) => method.toUpperCase()).join(", ");

	const msg = `Alert: Your check ${methods} for ${new_check_data.protocol}://${new_check_data.url} is currently ${new_check_data.state.toUpperCase()}!`;

	sendTwilioSms(new_check_data.phone, msg, (err_send_sms) => {
		if (!err_send_sms) {
			console.log("Hey Use !!! Alert sent to", new_check_data.phone);
		} else {
			console.log(err_send_sms);
		}
	});
};
worker.gatherAllChecks = () => {
	filesList("checks", (err_file_list, files) => {
		if (!err_file_list && files) {
			files.forEach((f) => {
				read("checks", f, (err_read_check_data, check_data) => {
					if (!err_read_check_data && check_data) {
						const checkData = parseJson(check_data);
						if (checkData.id) {
							worker.validateData(checkData);
						} else {
							console.log("ID is missing");
						}
					} else {
						console.log(`Something went wrong while reading the check data for  ${f}`);
					}
				});
			});
		} else {
			console.log("Errors in fetching the files");
		}
	});
};

worker.loop = () => {
	setInterval(() => {
		worker.gatherAllChecks();
		// }, 1000 * 60);
	}, 5000);
};

worker.init = () => {
	// execute every checks
	worker.gatherAllChecks();

	//call the loop so that checks will be checked every second and in any check times to check it will check
	worker.loop();
};

module.exports = worker;
