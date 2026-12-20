npm install zeromq
# PINNED to the SAME MAJOR the database driver bundles. BSON types carry a
# version brand and a foreign one is rejected on sight ("bson types must be
# from bson 6.x.x"), so this module and `@database-modules/db`'s mongodb are
# one decision, not two: the RPC wire moves BSON values between threads that
# mint them with the driver's copy. mongodb@7.5.0 depends on bson ^7.2.0.
# Raise the two together, never one alone.
npm install bson@7.3.2
