const { cuboid, cylinder } = require('@jscad/modeling').primitives
const { subtract } = require('@jscad/modeling').booleans
const { translate } = require('@jscad/modeling').transforms

const main = () => {
    const block = cuboid({ size: [40, 30, 8] })

    const hole = translate([0, 0, -10],
        cylinder({ radius: 5, height: 30 })
    )

    return subtract(block, hole)
}

module.exports = { main }