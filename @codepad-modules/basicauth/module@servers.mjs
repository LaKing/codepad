// @DOC Module definition for basicauth - exports the composed authenticate hook chain for use across server threads and announces the credential sources at boot
export default async function () {
    this.impose(this.ingress(ß.module.fastify));
    // Boot step 2000: every module.mjs has run, so this.config.users and ß.USERS_DIR are final.
    this.bootstep(2000).register(async () => {
        await this.run.announceCredentialSources();
    });

    return {
        authenticate: this.impose(ß.hooks.authenticate),
    };
}
