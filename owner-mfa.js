(() => {
    const formError = error => {
        if (error) throw error;
    };
    function create(tag, text) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        return node;
    }
    function codeDialog(title, instructions, verify, qr, chooser) {
        return new Promise(resolve => {
            const dialog = create("dialog");
            const form = create("form");
            const prompt = create("p", instructions);
            const status = create("p");
            status.setAttribute("role", "status");
            const input = create("input");
            input.inputMode = "numeric";
            input.autocomplete = "one-time-code";
            input.pattern = "[0-9]{6}";
            input.maxLength = 6;
            input.required = true;
            input.setAttribute("aria-label", "Six-digit authenticator code");
            const submit = create("button", "Verify code");
            const cancel = create("button", "Cancel");
            cancel.type = "button";
            cancel.onclick = () => dialog.close("cancel");
            form.append(create("h2", title), prompt);
            if (chooser) form.append(chooser);
            if (qr?.startsWith("data:image/svg+xml;utf-8,")) {
                const image = create("img");
                image.alt = "Scan this QR code with your authenticator app";
                image.src = qr;
                form.append(image);
            } else if (qr) {
                const image = create("img");
                image.alt = "Scan this QR code with your authenticator app";
                image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr);
                form.append(image);
            }
            form.append(input, submit, cancel, status);
            form.onsubmit = async event => {
                event.preventDefault();
                submit.disabled = true;
                cancel.disabled = true;
                try {
                    const {error} = await verify(input.value);
                    formError(error);
                    dialog.close("verified");
                } catch {
                    status.textContent = "That code could not be verified. Try a fresh code from your authenticator.";
                } finally {
                    submit.disabled = false;
                    cancel.disabled = false;
                }
            };
            dialog.addEventListener("cancel", event => {
                if (submit.disabled) event.preventDefault();
            });
            dialog.addEventListener("close", () => {
                const verified = dialog.returnValue === "verified";
                dialog.remove();
                resolve(verified);
            }, {once:true});
            dialog.append(form);
            document.body.append(dialog);
            dialog.showModal();
            input.focus();
        });
    }
    async function confirmSignIn(db) {
        const {data, error} = await db.auth.mfa.getAuthenticatorAssuranceLevel();
        formError(error);
        if (data.currentLevel === "aal2") return;
        if (data.nextLevel !== "aal2") throw Error("A verified authenticator is required for owner access.");
        const result = await db.auth.mfa.listFactors();
        formError(result.error);
        const factors = result.data.totp.filter(factor => factor.status === "verified");
        if (!factors.length) throw Error("No verified authenticator is available.");
        const selected = factors[0].id;
        if (factors.length>1) {
            const label = create("label", "Authenticator ");
            const select = create("select");
            for (const factor of factors) select.add(new Option(factor.friendly_name || "Authenticator",factor.id));
            label.append(select);
            const verified = await codeDialog("Owner sign-in verification", "Choose an enrolled authenticator and enter its six-digit code.",
                code => db.auth.mfa.challengeAndVerify({factorId:select.value,code}), null, label);
            if (verified) return requireVerifiedSession(db);
        } else if (await codeDialog("Owner sign-in verification", "Enter the six-digit code from your authenticator app.",
            code => db.auth.mfa.challengeAndVerify({factorId:selected,code}))) return requireVerifiedSession(db);
        await db.auth.signOut({scope:"local"});
        throw Error("Authenticator verification was canceled.");
    }
    async function requireVerifiedSession(db) {
        const { data, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
        formError(error);
        if (data.currentLevel !== "aal2") throw Error("Owner session did not reach authenticator assurance.");
    }
    function mount(db, container) {
        const status = create("p");
        status.setAttribute("role", "status");
        const button = create("button", "Add authenticator");
        button.type = "button";
        button.onclick = async () => {
            button.disabled = true;
            try {
                const name = "Cope’s Supply owner " + new Date().toISOString().slice(0,19);
                const {data,error} = await db.auth.mfa.enroll({factorType:"totp",friendlyName:name});
                formError(error);
                const verified = await codeDialog("Add an authenticator", "Scan the QR code and enter the six-digit code.", code =>
                    db.auth.mfa.challengeAndVerify({factorId:data.id,code}), data.totp.qr_code);
                if (verified) {
                    status.textContent = "Authenticator verified. This session stays open. Test a separate sign-in before enforcement.";
                } else {
                    const result = await db.auth.mfa.unenroll({factorId:data.id});
                    formError(result.error);
                    status.textContent = "Enrollment canceled.";
                }
            } catch {
                status.textContent = "Enrollment could not be completed. Your current session is still available.";
            } finally {
                button.disabled = false;
            }
        };
        container.replaceChildren(create("p","Set up and verify your authenticator before the separate enforcement step."),button,status);
    }
    window.ownerMfa = {confirmSignIn,mount};
})();
